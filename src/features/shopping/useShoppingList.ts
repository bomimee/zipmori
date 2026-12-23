import { useLoaded } from '@/shared/data';
import { getShoppingList, shoppingErrorMessage } from './shopping';

const fetchShoppingList = ({ householdId }: { householdId: string }) => getShoppingList(householdId);

/**
 * The household's list for the screen and the home row. It is read again when `signal` changes or the app returns to
 * the foreground; the last list stays on screen meanwhile.
 */
export const useShoppingList = (householdId: string, signal: number) => useLoaded(fetchShoppingList, { householdId }, shoppingErrorMessage, signal);
