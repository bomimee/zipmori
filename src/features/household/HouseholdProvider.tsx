import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { householdErrorMessage, listHouseholds, type Household } from './household';
import { readHouseholdSelection, writeHouseholdSelection } from './selectionStorage';

type Snapshot = {
  scope: object;
  actorId: string;
  status: 'loading' | 'ready' | 'error';
  households: Household[];
  selectedId: string;
  refreshing: boolean;
  error: string;
  revision: number;
};
type HouseholdContextValue = Omit<Snapshot, 'scope' | 'actorId' | 'selectedId'> & {
  selected: Household | null;
  refresh: (preferredId?: string) => Promise<boolean>;
  select: (householdId: string) => void;
};
const HouseholdContext = createContext<HouseholdContextValue | null>(null);

export function HouseholdProvider({ children }: { children: ReactNode }) {
  const { session, loading, configured } = useAuth();
  const actorId = session?.user.id ?? '';
  const enabled = Boolean(actorId && !loading && configured);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  // A new scope invalidates pending queries without remounting the invite/auth screen.
  const scope = useMemo(() => ({ actorId, enabled }), [actorId, enabled]);
  const runtime = useRef<{ scope: object; active: boolean; request: number; selectedId: string; writes: Promise<void> } | null>(null);
  const remember = useCallback((id: string) => {
    const current = runtime.current;
    if (!current || current.scope !== scope) return;
    current.writes = current.writes.then(() => writeHouseholdSelection(actorId, id || null)).catch(() => undefined);
  }, [actorId, scope]);

  const refresh = useCallback(async (preferredId?: string) => {
    const state = runtime.current;
    if (!enabled || !state?.active || state.scope !== scope) return false;
    const request = ++state.request;
    const current = () => state.active && state.request === request;
    setSnapshot((previous) => previous?.scope === scope && previous.status === 'ready'
      ? { ...previous, refreshing: true, error: '' }
      : { scope, actorId, status: 'loading', households: [], selectedId: '', refreshing: true, error: '', revision: request });
    try {
      const [households, storedId] = await Promise.all([
        listHouseholds(), readHouseholdSelection(actorId).catch(() => null),
      ]);
      if (!current()) return false;
      const candidate = [preferredId, state.selectedId, storedId].find((id) => id && households.some((row) => row.id === id));
      const selectedId = candidate || (households.length === 1 ? households[0].id : '');
      state.selectedId = selectedId;
      setSnapshot({ scope, actorId, status: 'ready', households, selectedId, refreshing: false, error: '', revision: request });
      remember(selectedId);
      return !preferredId || selectedId === preferredId;
    } catch (error) {
      if (current()) {
        state.selectedId = '';
        setSnapshot({ scope, actorId, status: 'error', households: [], selectedId: '', refreshing: false, error: householdErrorMessage(error), revision: request });
      }
      return false;
    }
  }, [actorId, enabled, remember, scope]);

  useEffect(() => {
    const state = { scope, active: true, request: 0, selectedId: '', writes: Promise.resolve() };
    runtime.current = state;
    const timer = setTimeout(() => { void refresh(); }, 0);
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void refresh(); });
    return () => { state.active = false; clearTimeout(timer); subscription.remove(); };
  }, [refresh, scope]);

  const visible = enabled && snapshot?.scope === scope ? snapshot : null;
  const select = (householdId: string) => {
    const state = runtime.current;
    if (!state?.active || state.scope !== scope || visible?.status !== 'ready' || visible.refreshing || !visible.households.some((row) => row.id === householdId)) return;
    state.selectedId = householdId;
    setSnapshot({ ...visible, selectedId: householdId });
    remember(householdId);
  };
  const value: HouseholdContextValue = {
    status: visible?.status ?? 'loading', households: visible?.households ?? [],
    selected: visible?.households.find((row) => row.id === visible.selectedId) ?? null,
    refreshing: visible?.refreshing ?? false, error: visible?.error ?? '', refresh, select,
    revision: visible?.revision ?? 0,
  };
  return <HouseholdContext.Provider value={value}>{children}</HouseholdContext.Provider>;
}

export function useHousehold() {
  const value = useContext(HouseholdContext);
  if (!value) throw new Error('useHousehold must be used within HouseholdProvider');
  return value;
}
