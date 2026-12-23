import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { errorCode } from './errors';

/** A counter that grows when the app returns to the foreground, plus a manual retry. */
export function useForegroundReload() {
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setReload((value) => value + 1);
    });
    return () => subscription.remove();
  }, []);
  const retry = useCallback(() => setReload((value) => value + 1), []);
  return [reload, retry] as const;
}

export type Page<Row, Cursor> = { rows: Row[]; next: Cursor | null };
type PagedState<Row, Cursor> = {
  key: string; status: 'ready' | 'error'; rows: Row[]; next: Cursor | null;
  error: string; loadingMore: boolean; moreError: string;
};

/**
 * One filtered, paged list. Every change of `params`, `signal` or a foreground return starts a
 * new generation; responses of an older generation are never shown. `params` must be JSON data,
 * and `fetchPage` and `describe` stable (module-level) functions.
 */
export function usePagedList<Params, Row, Cursor>(
  fetchPage: (params: Params, after: Cursor | null) => Promise<Page<Row, Cursor>>,
  params: Params, describe: (error: unknown) => string, signal = 0,
) {
  const [reload, retry] = useForegroundReload();
  const key = JSON.stringify([params, signal, reload]);
  const [page, setPage] = useState<PagedState<Row, Cursor> | null>(null);

  useEffect(() => {
    let active = true;
    const [current] = JSON.parse(key) as [Params];
    fetchPage(current, null).then((result) => {
      if (active) setPage({ key, status: 'ready', rows: result.rows, next: result.next, error: '', loadingMore: false, moreError: '' });
    }).catch((error: unknown) => {
      if (active) setPage({ key, status: 'error', rows: [], next: null, error: describe(error), loadingMore: false, moreError: '' });
    });
    return () => { active = false; };
  }, [describe, fetchPage, key]);

  const visible = page?.key === key ? page : null;
  const loadMore = () => {
    if (!visible || visible.status !== 'ready' || !visible.next || visible.loadingMore) return;
    const generation = visible.key;
    const [current] = JSON.parse(generation) as [Params];
    const after = visible.next;
    setPage({ ...visible, loadingMore: true, moreError: '' });
    const settle = (update: (state: PagedState<Row, Cursor>) => PagedState<Row, Cursor>) => setPage((state) =>
      state?.key === generation && state.loadingMore ? update(state) : state);
    fetchPage(current, after).then((result) => settle((state) => ({
      ...state, rows: [...state.rows, ...result.rows], next: result.next, loadingMore: false,
    }))).catch((error: unknown) => settle((state) => ({ ...state, loadingMore: false, moreError: describe(error) })));
  };
  return {
    status: visible?.status ?? 'loading', rows: visible?.rows ?? [], hasMore: !!visible?.next,
    error: visible?.error ?? '', loadingMore: visible?.loadingMore ?? false, moreError: visible?.moreError ?? '',
    loadMore, retry,
  } as const;
}

type LoadedState<Value> = {
  key: string; query: string; status: 'ready' | 'error'; value: Value | null; error: string; missing: boolean;
};

/**
 * The latest copy of one record; `missing` when it was deleted or is no longer visible (PT404). While the same record is
 * read again (focus, a foreground return, a retry), the last good copy stays visible: a screen that waited for it then
 * stays mounted, so work it started keeps going. S22-J: picking a photo puts the app in the background, and the
 * returning reload used to swap the place screen for a spinner, so the upload finished in a section nobody saw.
 *
 * S23-G `change`: what a command just did, applied to the copy on screen so it shows before the record is read again.
 * Give `signal` a new value in the same step: the read that starts replaces the changed copy, and a read that began
 * before the command, which may not have what it did, is no longer shown. Without a copy on screen it does nothing.
 */
export function useLoaded<Params, Value>(
  fetchOne: (params: Params) => Promise<Value>, params: Params, describe: (error: unknown) => string, signal = 0,
) {
  const [reload, retry] = useForegroundReload();
  const query = JSON.stringify(params);
  const key = JSON.stringify([query, signal, reload]);
  const [state, setState] = useState<LoadedState<Value> | null>(null);
  useEffect(() => {
    let active = true;
    const [current] = JSON.parse(key) as [string];
    fetchOne(JSON.parse(current) as Params).then((value) => {
      if (active) setState({ key, query: current, status: 'ready', value, error: '', missing: false });
    }).catch((error: unknown) => {
      if (active) setState({ key, query: current, status: 'error', value: null, error: describe(error), missing: errorCode(error) === 'PT404' });
    });
    return () => { active = false; };
  }, [describe, fetchOne, key]);
  // Other params, or an error being retried, show loading as before.
  const visible = state?.key === key || (state?.query === query && state.status === 'ready') ? state : null;
  const change = useCallback((update: (value: Value) => Value) => setState((current) =>
    (current && current.value !== null ? { ...current, value: update(current.value) } : current)), []);
  return {
    status: visible?.status ?? 'loading', value: visible?.value ?? null,
    error: visible?.error ?? '', missing: visible?.missing ?? false, retry, change,
  } as const;
}
