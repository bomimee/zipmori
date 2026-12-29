import * as SecureStore from 'expo-secure-store';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { BoughtItem } from '@/features/shopping/shopping';
import { countToPutAway, learnPlace, placeFor, readPutPlaces, usePutPlaces, writePutPlaces, type PutPlaces } from '../putPlaces';

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));

const none: PutPlaces = new Map();
/** The device's storage: what is written is what the next read says. */
let device: Record<string, string>;
beforeEach(() => {
  jest.resetAllMocks();
  device = {};
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => device[key] ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { device[key] = value; });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => { delete device[key]; });
});

test('S24-J-A a place put right goes before what the name says, whatever amount is written with it', () => {
  const kept = learnPlace(learnPlace(none, '감자 2kg', 'FRIDGE'), '새 과자', 'NONE');
  expect(['감자', '햇감자', '감자 한 박스', '새 과자', '양파', '모르는 것'].map((title) => placeFor(title, kept))).toEqual(['FRIDGE', 'PANTRY', 'FRIDGE', 'NONE', 'PANTRY', null]);
  // Put back where its name says, nothing is left of it; the map given is as it was.
  expect([...learnPlace(kept, '감자', 'PANTRY')]).toEqual([['새 과자', 'NONE']]);
  expect(kept.size).toBe(2);
  // The same place as the name says is not kept at all.
  expect(learnPlace(none, '우유', 'FRIDGE').size).toBe(0);
});

test('S24-J-A what is kept fits in the device\'s storage: the names put right longest ago make room', () => {
  let kept = none;
  for (let index = 0; index < 90; index += 1) kept = learnPlace(kept, `${'가나다라마바사아자차'[index % 10]}${'타파하거너더러머버'[Math.floor(index / 10)]}집`, 'FREEZER');
  const stored = writePutPlaces(kept)!;
  // A Korean letter takes three bytes.
  expect(encodeURIComponent(stored).replace(/%../g, 'x').length).toBeLessThanOrEqual(1900);
  const back = [...readPutPlaces(stored)];
  expect(back.length).toBeGreaterThan(50);
  expect(back.length).toBeLessThan(90);
  expect(back).toEqual([...kept].slice(-back.length));
  // Put right again, a name is the latest one.
  const again = learnPlace(kept, [...kept.keys()][0], 'PANTRY');
  expect([...again.keys()].at(-1)).toBe([...kept.keys()][0]);
  expect(writePutPlaces(none)).toBeNull();
});

test('S24-J-A anything else found in the storage is left out', () => {
  for (const stored of [null, '', 'not json', 'null', '{}', '7', '"x"']) expect(readPutPlaces(stored).size).toBe(0);
  expect([...readPutPlaces(JSON.stringify([['감자', 'FRIDGE'], ['', 'FRIDGE'], ['우유', 'CELLAR'], ['휴지', 'NONE'], 'x', null, [7, 'FRIDGE'], ['김치']]))]).toEqual([['감자', 'FRIDGE'], ['휴지', 'NONE']]);
});

test('S24-J-A it is read when the screen is shown and kept apart for each account and household', async () => {
  const first = await renderHook(({ actor, home, signal }: { actor: string; home: string; signal: number }) => usePutPlaces(actor, home, signal), { initialProps: { actor: 'mom', home: 'home', signal: 0 } });
  const now = () => first.result.current;
  await waitFor(() => expect(now().kept).toEqual(none));
  await act(async () => { now().learn('감자', 'FRIDGE'); now().learn('새 과자', 'NONE'); });
  expect(device).toEqual({ 'zipmori.put-places.mom.home': JSON.stringify([['감자', 'FRIDGE'], ['새 과자', 'NONE']]) });
  // What is on screen does not move for it; shown again, it does.
  expect(now().kept).toEqual(none);
  await first.rerender({ actor: 'mom', home: 'home', signal: 1 });
  await waitFor(() => expect(now().kept).toEqual(new Map([['감자', 'FRIDGE'], ['새 과자', 'NONE']])));
  // Another household, or another account on this device, starts with nothing.
  let read!: () => void;
  jest.mocked(SecureStore.getItemAsync).mockImplementationOnce(() => new Promise((resolve) => { read = () => resolve(null); }));
  await first.rerender({ actor: 'mom', home: 'other', signal: 1 });
  // Until its own are read, not those of the household before.
  expect(now().kept).toBeNull();
  await act(async () => { read(); });
  expect(now().kept).toEqual(none);
  await act(async () => { now().learn('감자', 'FREEZER'); });
  await first.rerender({ actor: 'dad', home: 'home', signal: 1 });
  await waitFor(() => expect(now().kept).toEqual(none));
  await first.rerender({ actor: 'mom', home: 'home', signal: 1 });
  await waitFor(() => expect(now().kept?.get('감자')).toBe('FRIDGE'));
  // Everything put back as the names say leaves nothing behind.
  await act(async () => { now().learn('감자', 'PANTRY'); now().learn('새 과자', 'FRIDGE'); });
  expect(JSON.parse(device['zipmori.put-places.mom.home'])).toEqual([['새 과자', 'FRIDGE']]);
});

test('S24-J-A storage that fails is as if nothing was put right yet, and does not stop what comes after', async () => {
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('locked'));
  const { result, rerender } = await renderHook(({ signal }: { signal: number }) => usePutPlaces('mom', 'home', signal), { initialProps: { signal: 0 } });
  await waitFor(() => expect(result.current.kept).toEqual(none));
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('full'));
  await act(async () => { result.current.learn('감자', 'FRIDGE'); });
  await act(async () => { result.current.learn('양파', 'FRIDGE'); });
  expect(JSON.parse(device['zipmori.put-places.mom.home'])).toEqual([['감자', 'FRIDGE'], ['양파', 'FRIDGE']]);
  await rerender({ signal: 1 });
  await waitFor(() => expect(result.current.kept?.size).toBe(2));
});

test('S24-J-A what may go in the fridge is counted: written lines not put there yet, without what is known not to', () => {
  const line = (title: string, rest: Partial<BoughtItem> = {}): BoughtItem => ({ id: title, title, consumable_id: null, bought_by: null, bought_at: '2027-01-04T00:00:00Z', stored: false, ...rest });
  const bought = [line('우유'), line('모르는 것'), line('휴지'), line('두부', { stored: true }), line('필터 부품', { consumable_id: 'c1', stored: undefined }), line('쌀')];
  expect(countToPutAway({ bought }, none)).toBe(3);
  expect(countToPutAway({ bought }, new Map([['쌀', 'NONE'], ['휴지', 'PANTRY']]))).toBe(3);
  expect(countToPutAway({ bought }, new Map([['쌀', 'NONE']]))).toBe(2);
});
