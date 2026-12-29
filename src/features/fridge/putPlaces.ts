import { useCallback, useEffect, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { ShoppingList } from '@/features/shopping/shopping';
import { fridgePlaces } from './fridge';
import { foodName, guessFood, type PutPlace } from './foodGuide';

/**
 * S24-J-A: where this person puts a thing the app guessed wrong or did not know, by name, so it is right the next time.
 * Kept on this device, apart for each account and household; nothing of it is sent.
 */
export type PutPlaces = ReadonlyMap<string, PutPlace>;
const keyFor = (actorId: string, householdId: string) => `zipmori.put-places.${actorId}.${householdId}`;
/** Secure storage takes about 2 KB for a value: the oldest names make room. */
const roomInBytes = 1900;
const places: readonly string[] = [...fridgePlaces.map(({ value }) => value), 'NONE'];

const bytes = (value: string) => encodeURIComponent(value).replace(/%../g, 'x').length;
/** The names as kept, latest last; the oldest are dropped until they fit. Null when there are none. */
export function writePutPlaces(kept: PutPlaces): string | null {
  const entries = [...kept];
  while (entries.length && bytes(JSON.stringify(entries)) > roomInBytes) entries.shift();
  return entries.length ? JSON.stringify(entries) : null;
}
/** What was kept, leaving out anything another version or damage put there. */
export function readPutPlaces(stored: string | null): PutPlaces {
  let value: unknown;
  try {
    value = JSON.parse(stored ?? '[]');
  } catch {
    return new Map();
  }
  const isEntry = (entry: unknown): entry is [string, PutPlace] => Array.isArray(entry) && typeof entry[0] === 'string' && !!entry[0] && places.includes(entry[1] as string);
  return new Map(Array.isArray(value) ? value.filter(isEntry) : []);
}
/** `title` goes to `place` from now on. What the name alone says already is not kept. */
export function learnPlace(kept: PutPlaces, title: string, place: PutPlace): PutPlaces {
  const next = new Map(kept);
  // Taken out first, so that the latest is last.
  next.delete(foodName(title));
  if (guessFood(title).place !== place) next.set(foodName(title), place);
  return next;
}
/** Where `title` goes: as it was put right before, or as its name says, or null when neither tells. */
export const placeFor = (title: string, kept: PutPlaces): PutPlace | null => kept.get(foodName(title)) ?? guessFood(title).place;

/** The bought lines that may go in the fridge: written ones not put there yet, without what is known not to. */
export const countToPutAway = (list: Pick<ShoppingList, 'bought'>, kept: PutPlaces) =>
  list.bought.filter((line) => line.stored === false && placeFor(line.title, kept) !== 'NONE').length;

async function read(key: string): Promise<string | null> {
  return Platform.OS === 'web' ? globalThis.localStorage?.getItem(key) ?? null : SecureStore.getItemAsync(key);
}
async function write(key: string, value: string | null): Promise<void> {
  if (Platform.OS === 'web') {
    if (value) globalThis.localStorage?.setItem(key, value);
    else globalThis.localStorage?.removeItem(key);
  } else if (value) await SecureStore.setItemAsync(key, value);
  else await SecureStore.deleteItemAsync(key);
}

// One write after another, so the last correction is the one kept; reading waits for them.
let writing: Promise<unknown> = Promise.resolve();

/**
 * The places kept when the screen was last shown (`signal`), or null while they are read. A correction made now is kept
 * for the next time and does not move what is on screen.
 */
export function usePutPlaces(actorId: string | undefined, householdId: string, signal: number) {
  const key = actorId ? keyFor(actorId, householdId) : null;
  const [shown, setShown] = useState<{ key: string | null; kept: PutPlaces } | null>(null);
  const latest = useRef<PutPlaces>(new Map());
  useEffect(() => {
    let current = true;
    const show = (kept: PutPlaces) => {
      if (!current) return;
      latest.current = kept;
      setShown({ key, kept });
    };
    // What cannot be read is as if nothing was put right yet.
    if (key) void writing.then(() => read(key)).then((stored) => show(readPutPlaces(stored)), () => show(new Map()));
    else show(new Map());
    return () => { current = false; };
  }, [key, signal]);
  const learn = useCallback((title: string, place: PutPlace) => {
    latest.current = learnPlace(latest.current, title, place);
    const value = writePutPlaces(latest.current);
    // Not kept: the next time it is asked again. Nothing on screen depends on it.
    if (key) writing = writing.then(() => write(key, value)).catch(() => undefined);
  }, [key]);
  return { kept: shown?.key === key ? shown.kept : null, learn } as const;
}
