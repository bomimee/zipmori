import { useLoaded } from '@/shared/data';
import { householdErrorMessage, listHouseholdMembers } from './household';

const fetchMembers = ({ householdId }: { householdId: string }) => listHouseholdMembers(householdId);

/** The household's active members, re-read with `signal` and on return to the foreground. */
export function useHouseholdMembers(householdId: string, signal = 0) {
  const { value, ...state } = useLoaded(fetchMembers, { householdId }, householdErrorMessage, signal);
  return { ...state, members: value ?? [] } as const;
}
