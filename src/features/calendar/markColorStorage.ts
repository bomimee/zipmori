import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

// S24-D: my dot colors stay on this device, apart for each account that signs in on it. Nothing of them is sent.
const keyFor = (actorId: string) => `zipmori.calendar-colors.${actorId}`;

export async function readStoredMarkColors(actorId: string): Promise<string | null> {
  const key = keyFor(actorId);
  return Platform.OS === 'web' ? globalThis.localStorage?.getItem(key) ?? null : SecureStore.getItemAsync(key);
}

/** null goes back to the app's own colors. */
export async function writeStoredMarkColors(actorId: string, value: string | null): Promise<void> {
  const key = keyFor(actorId);
  if (Platform.OS === 'web') {
    if (value) globalThis.localStorage?.setItem(key, value);
    else globalThis.localStorage?.removeItem(key);
  } else if (value) await SecureStore.setItemAsync(key, value);
  else await SecureStore.deleteItemAsync(key);
}
