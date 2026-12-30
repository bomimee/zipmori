import { useLoaded } from '@/shared/data';
import { fridgeErrorMessage, getFridge } from './fridge';

const fetchFridge = ({ householdId }: { householdId: string }) => getFridge(householdId);
const fetchHint = async ({ householdId }: { householdId: string | null }) => (householdId === null ? [] : getFridge(householdId));

/** What the household has. Read again when `signal` changes or the app returns to the foreground; the last list stays meanwhile. */
export const useFridge = (householdId: string, signal: number) => useLoaded(fetchFridge, { householdId }, fridgeErrorMessage, signal);

/**
 * S24-K-A: the same for a hint shown outside the fridge. While it loads and when it cannot be read there is nothing to
 * hint at, so the list is empty; without a household nothing is asked.
 */
export const useFridgeHint = (householdId: string | null, signal: number) => useLoaded(fetchHint, { householdId }, fridgeErrorMessage, signal).value ?? [];
