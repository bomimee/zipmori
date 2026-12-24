import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Items from '../../../../app/(tabs)/items';
import ItemDetailRoute from '../../../../app/items/[id]';
import LocationDetailRoute from '../../../../app/locations/[id]';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { getLocation, listLocations, type Location } from '@/features/locations/locations';
import { holdItem, listItemHolds, releaseItem, type ItemHold } from '../holds';
import { getItem, listItems, type Item } from '../items';

// The real routes and screens; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
const mockNames = new Map([['son-account', '하준']]);
jest.mock('@/features/household/MemberNames', () => ({
  ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: () => mockNames,
}));
jest.mock('@/features/locations/locations', () => ({
  ...jest.requireActual('@/features/locations/locations'), listLocations: jest.fn(), getLocation: jest.fn(),
}));
// ITM-003 lists linked consumables, tasks and photos; none exist in these scenarios.
jest.mock('@/features/consumables/consumables', () => ({
  ...jest.requireActual('@/features/consumables/consumables'), listConsumables: jest.fn(async () => ({ rows: [], next: null })),
}));
jest.mock('@/features/tasks/tasks', () => ({ ...jest.requireActual('@/features/tasks/tasks'), listItemTasks: jest.fn(async () => []) }));
jest.mock('@/features/tasks/repeat', () => ({ ...jest.requireActual('@/features/tasks/repeat'), fillTaskOccurrences: jest.fn(async () => ({})) }));
jest.mock('@/features/photos/photos', () => ({ ...jest.requireActual('@/features/photos/photos'), listPhotos: jest.fn(async () => []) }));
jest.mock('../items', () => ({
  ...jest.requireActual('../items'), listItems: jest.fn(), getItem: jest.fn(), createItemRequestId: jest.fn(() => 'request'),
}));
jest.mock('../holds', () => ({ ...jest.requireActual('../holds'), listItemHolds: jest.fn(), holdItem: jest.fn(), releaseItem: jest.fn() }));

const house: Location = { id: 'house', parent_id: null, name: '집', kind: 'OTHER', description: null, version: 1, child_count: 0, item_count: 2, total_item_count: 2, path: [] };
const thing = (id: string, name: string): Item => ({
  id, location_id: 'house', name, category: 'OTHER', quantity: 1, tags: [], version: 1, updated_at: '2026-12-11T01:00:00Z',
  location_path: [{ id: 'house', name: '집' }], description: null, brand: null, model_name: null, purchase_date: null,
  created_at: '2026-12-11T01:00:00Z', last_verified_at: '2026-12-11T01:00:00Z', last_verified_by: 'synthetic-account',
});
const stored = [thing('scissors', '가위'), thing('charger', '충전기')];
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
// A minimal stand-in for the server: the marks as the two commands leave them, the latest first.
let server: ItemHold[] = [];
const mocked = (command: unknown) => command as jest.Mock;
beforeEach(() => {
  server = [];
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(listLocations).mockImplementation(async ({ parentId }) => ({ rows: parentId ? [] : [house], next: null }));
  jest.mocked(getLocation).mockResolvedValue(house);
  jest.mocked(listItems).mockImplementation(async () => ({ rows: stored.map((row) => ({ ...row, total_count: stored.length })), next: null }));
  jest.mocked(getItem).mockImplementation(async (_household, id) => {
    const row = stored.find((entry) => entry.id === id);
    if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
    return row;
  });
  jest.mocked(listItemHolds).mockImplementation(async (_household, itemId = null) =>
    server.filter((hold) => itemId === null || hold.item_id === itemId).map((hold) => ({ ...hold })));
  jest.mocked(holdItem).mockImplementation(async ({ itemId, expectedHolderId }) => {
    if ((server.find((hold) => hold.item_id === itemId)?.holder_id ?? null) !== expectedHolderId) throw { code: 'PT409', message: 'HOLDER_CHANGED' };
    const heldAt = new Date().toISOString();
    server = [{ item_id: itemId, item_name: stored.find((row) => row.id === itemId)!.name, holder_id: 'synthetic-account', held_at: heldAt },
      ...server.filter((hold) => hold.item_id !== itemId)];
    return { heldAt };
  });
  jest.mocked(releaseItem).mockImplementation(async ({ itemId, expectedHolderId }) => {
    if (!server.some((hold) => hold.item_id === itemId && hold.holder_id === expectedHolderId)) throw { code: 'PT409', message: 'HOLDER_CHANGED' };
    server = server.filter((hold) => hold.item_id !== itemId);
  });
});
afterEach(() => { jest.clearAllMocks(); });

function Providers({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <AuthProvider><HouseholdProvider>{children}</HouseholdProvider></AuthProvider>
  </SafeAreaProvider>;
}
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': TabLayout, '(tabs)/items': Items,
  'items/[id]': ItemDetailRoute, 'locations/[id]': LocationDetailRoute,
  start: () => <Text>시작 화면</Text>, households: () => <Text>가족 공간 선택</Text>,
};
const back = () => act(async () => { router.back(); });
const holdReads = () => mocked(listItemHolds).mock.calls.map(([household, item]) => `${household}:${item ?? 'all'}`);

test('who has a thing is seen on the items tab, on its own screen and in its place, and follows what is said there', async () => {
  server = [{ item_id: 'scissors', item_name: '가위', holder_id: 'son-account', held_at: hoursAgo(24) }];
  await renderRouter(routes, { initialUrl: '/items', wrapper: Providers });
  // The tab: what is in use first, and the same words in the thing's row.
  expect(await screen.findByRole('header', { name: '쓰는 중인 물건 1개' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: '가위, 하준 쓰는 중 · 집 · 기타' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '충전기, 집 · 기타' })).toBeTruthy();
  // One read gives the tab both.
  expect(holdReads()).toEqual(['synthetic-home:all']);

  await fireEvent.press(screen.getByRole('button', { name: '가위, 하준 쓰는 중 · 어제부터' }));
  await waitFor(() => expect(screen).toHavePathname('/items/scissors'));
  expect(await screen.findByText('하준 쓰는 중 · 어제부터')).toBeTruthy();
  expect(holdReads().at(-1)).toBe('synthetic-home:scissors');
  await fireEvent.press(screen.getByRole('button', { name: '지금은 내가 써요' }));
  expect(holdItem).toHaveBeenLastCalledWith({ householdId: 'synthetic-home', itemId: 'scissors', expectedHolderId: 'son-account' }, 'request');
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();

  // Its place says so on the chip.
  await fireEvent.press(screen.getByRole('button', { name: '보관 장소 보기' }));
  await waitFor(() => expect(screen).toHavePathname('/locations/house'));
  expect(await screen.findByRole('button', { name: '가위, 내가 쓰는 중 · 기타' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '충전기, 기타' })).toBeTruthy();
  await back();
  await waitFor(() => expect(screen).toHavePathname('/items/scissors'));

  // Back on the tab the card and the row are read again.
  await back();
  await waitFor(() => expect(screen).toHavePathname('/items'));
  expect(await screen.findByRole('button', { name: '가위, 내가 쓰는 중 · 오늘부터' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '가위, 내가 쓰는 중 · 집 · 기타' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '가위, 하준 쓰는 중 · 집 · 기타' })).toBeNull();

  // Put back from its own screen: the tab has nothing in use any more.
  await fireEvent.press(screen.getByRole('button', { name: '가위, 내가 쓰는 중 · 집 · 기타' }));
  await waitFor(() => expect(screen).toHavePathname('/items/scissors'));
  await fireEvent.press(await screen.findByRole('button', { name: '제자리에 뒀어요' }));
  expect(releaseItem).toHaveBeenLastCalledWith({ householdId: 'synthetic-home', itemId: 'scissors', expectedHolderId: 'synthetic-account' }, 'request');
  expect(await screen.findByText('쓰는 사람이 없어요. 가져가서 쓰는 동안 표시해 두면 가족이 찾아다니지 않아도 돼요.')).toBeTruthy();
  await back();
  await waitFor(() => expect(screen).toHavePathname('/items'));
  expect(await screen.findByRole('button', { name: '가위, 집 · 기타' })).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('header', { name: '쓰는 중인 물건 1개' })).toBeNull());
  expect(screen.queryByText(/쓰는 중인 물건/)).toBeNull();
});

test('a server without the feature: the tab, the thing and its place are as they were', async () => {
  jest.mocked(listItemHolds).mockRejectedValue({ code: 'PGRST202', message: 'Could not find the function' });
  await renderRouter(routes, { initialUrl: '/items', wrapper: Providers });
  expect(await screen.findByRole('button', { name: '가위, 집 · 기타' })).toBeTruthy();
  await waitFor(() => expect(holdReads()).toEqual(['synthetic-home:all']));
  expect(screen.queryByText(/쓰는 중/)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '가위, 집 · 기타' }));
  await waitFor(() => expect(screen).toHavePathname('/items/scissors'));
  expect(await screen.findByRole('header', { name: '물건 정보' })).toBeTruthy();
  await waitFor(() => expect(holdReads().at(-1)).toBe('synthetic-home:scissors'));
  expect(screen.queryByText('지금 쓰는 사람')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '보관 장소 보기' }));
  await waitFor(() => expect(screen).toHavePathname('/locations/house'));
  expect(await screen.findByRole('button', { name: '가위, 기타' })).toBeTruthy();
  expect(screen.queryByText(/쓰는 중/)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});
