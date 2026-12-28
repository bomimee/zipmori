import { useLoaded } from '@/shared/data';
import { fridgeErrorMessage, getFridge } from './fridge';

const fetchFridge = ({ householdId }: { householdId: string }) => getFridge(householdId);

/** What the household has. Read again when `signal` changes or the app returns to the foreground; the last list stays meanwhile. */
export const useFridge = (householdId: string, signal: number) => useLoaded(fetchFridge, { householdId }, fridgeErrorMessage, signal);
