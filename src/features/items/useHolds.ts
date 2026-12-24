import { useMemo } from 'react';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { useLoaded } from '@/shared/data';
import { holdErrorMessage, holderWords, listItemHolds, type ItemHold } from './holds';

type Params = { householdId: string; itemId: string | null };
const fetchHolds = ({ householdId, itemId }: Params) => listItemHolds(householdId, itemId);
const none: readonly ItemHold[] = [];

/**
 * One thing's mark, as a list of none or one. It is read again when `signal` changes or the app returns to the
 * foreground; `value` is null while it first loads and when it cannot load.
 */
export const useItemHold = (householdId: string, itemId: string, signal = 0) =>
  useLoaded(fetchHolds, { householdId, itemId }, holdErrorMessage, signal);

/**
 * S23-I: who has what in the household, for lists: the marks themselves (the latest first) and what to say beside
 * each item. Like a badge it is a hint: while it loads and when it cannot load (for example before the server has
 * the feature) there are none.
 */
export function useItemHolds(householdId: string, signal = 0) {
  const { session } = useAuth();
  const names = useMemberNames();
  const me = session?.user.id;
  const { value } = useLoaded(fetchHolds, { householdId, itemId: null }, holdErrorMessage, signal);
  const holds = value ?? none;
  const marks: ReadonlyMap<string, string> = useMemo(
    () => new Map(holds.map((hold) => [hold.item_id, holderWords(hold.holder_id, me, names)])), [holds, me, names]);
  return { holds, marks } as const;
}
