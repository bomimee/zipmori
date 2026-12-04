import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

// Only a household ID is remembered, scoped to the signed-in account. It is never authority.
const keyFor = (actorId: string) => `zipmori.household.${actorId}`;

export async function readHouseholdSelection(actorId: string): Promise<string | null> {
  const key = keyFor(actorId);
  return Platform.OS === 'web' ? globalThis.localStorage?.getItem(key) ?? null : SecureStore.getItemAsync(key);
}

export async function writeHouseholdSelection(actorId: string, householdId: string | null): Promise<void> {
  const key = keyFor(actorId);
  if (Platform.OS === 'web') {
    if (householdId) globalThis.localStorage?.setItem(key, householdId);
    else globalThis.localStorage?.removeItem(key);
  } else if (householdId) await SecureStore.setItemAsync(key, householdId);
  else await SecureStore.deleteItemAsync(key);
}
