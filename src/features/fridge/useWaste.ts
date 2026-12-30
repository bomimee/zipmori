import { useMemo } from 'react';
import { useLoaded } from '@/shared/data';
import { addDays, householdToday } from '@/shared/dates';
import { getWaste, lateDays, timesThrown, wasteErrorMessage, type Waste } from './waste';

/** What was thrown away from one day to another, for looking back. */
export const useWaste = (householdId: string, from: string, to: string, signal: number) =>
  useLoaded(getWaste, { householdId, from, to }, wasteErrorMessage, signal);

const none: Waste[] = [];
/** How often each food was thrown away lately, for the shopping list. While it is not known, and when it cannot be read, nothing. */
export function useTimesThrown(householdId: string, signal: number) {
  const today = householdToday();
  const waste = useLoaded(getWaste, { householdId, from: addDays(today, 1 - lateDays), to: today }, wasteErrorMessage, signal).value ?? none;
  return useMemo(() => timesThrown(waste), [waste]);
}
