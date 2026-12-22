import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Home from '../../../../app/(tabs)';
import Items from '../../../../app/(tabs)/items';
import ItemDetailRoute from '../../../../app/items/[id]';
import NewItemRoute from '../../../../app/items/new';
import EditItemRoute from '../../../../app/items/edit';
import BoxBatchRoute from '../../../../app/items/batch';
import LocationDetailRoute from '../../../../app/locations/[id]';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { getLocation, listLocations, type Location } from '@/features/locations/locations';
import { listPhotos } from '@/features/photos/photos';
import { createItem, createItemsInBox, getItem, listItems, updateItem, type Item } from '../items';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/features/locations/locations', () => ({
  ...jest.requireActual('@/features/locations/locations'), listLocations: jest.fn(), getLocation: jest.fn(),
}));
// ITM-003 lists linked consumables; none exist in these scenarios.
jest.mock('@/features/consumables/consumables', () => ({
  ...jest.requireActual('@/features/consumables/consumables'), listConsumables: jest.fn(async () => ({ rows: [], next: null })),
}));
// ITM-003 lists linked tasks (S19-D); none exist in these scenarios.
jest.mock('@/features/tasks/tasks', () => ({ ...jest.requireActual('@/features/tasks/tasks'), listItemTasks: jest.fn(async () => []) }));
jest.mock('@/features/tasks/repeat', () => ({ ...jest.requireActual('@/features/tasks/repeat'), fillTaskOccurrences: jest.fn(async () => ({})) }));
// ITM-003 and LOC-003 list photos; none exist in these scenarios.
jest.mock('@/features/photos/photos', () => ({
  ...jest.requireActual('@/features/photos/photos'),
  listPhotos: jest.fn(async () => []),
}));
jest.mock('../items', () => ({
  ...jest.requireActual('../items'),
  listItems: jest.fn(), getItem: jest.fn(), createItem: jest.fn(), updateItem: jest.fn(), createItemsInBox: jest.fn(), createItemRequestId: jest.fn(() => 'request'),
}));

const house: Location = { id: 'house', parent_id: null, name: '집', kind: 'OTHER', description: null, version: 1, child_count: 0, item_count: 0, total_item_count: 0, path: [] };
// A minimal stand-in for the server: what was saved is what the next read returns.
let stored: Item[] = [];
const summaryOf = (row: Item) => ({ ...row, total_count: stored.length });
beforeEach(() => {
  stored = [];
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(listLocations).mockImplementation(async ({ parentId }) => ({ rows: parentId ? [] : [house], next: null }));
  jest.mocked(getLocation).mockImplementation(async () => ({ ...house, item_count: stored.length, total_item_count: stored.length }));
  jest.mocked(listItems).mockImplementation(async ({ filters }) => ({
    rows: stored.filter((row) => !filters.location || row.location_id === filters.location.id).map(summaryOf), next: null,
  }));
  jest.mocked(getItem).mockImplementation(async (_household, id) => {
    const row = stored.find((entry) => entry.id === id);
    if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
    return row;
  });
  jest.mocked(createItem).mockImplementation(async (input) => {
    stored.push({
      id: 'passport', location_id: input.locationId, name: input.name.trim(), category: input.category, quantity: Number(input.quantity),
      tags: [], version: 1, updated_at: '2026-12-11T01:00:00Z', location_path: [{ id: 'house', name: '집' }], description: null,
      brand: null, model_name: null, purchase_date: null, created_at: '2026-12-11T01:00:00Z', last_verified_at: '2026-12-11T01:00:00Z',
      last_verified_by: 'synthetic-account',
    });
    return { household_id: input.householdId, item_id: 'passport', version: 1 };
  });
  jest.mocked(updateItem).mockImplementation(async (input) => {
    stored = stored.map((row) => (row.id === input.itemId ? { ...row, name: input.name.trim(), version: row.version + 1 } : row));
    return { household_id: input.householdId, item_id: input.itemId, version: input.expectedVersion + 1 };
  });
});

function Providers({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <AuthProvider><HouseholdProvider>{children}</HouseholdProvider></AuthProvider>
  </SafeAreaProvider>;
}
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': TabLayout, '(tabs)/index': Home, '(tabs)/items': Items,
  'items/[id]': ItemDetailRoute, 'items/new': NewItemRoute, 'items/edit': EditItemRoute, 'items/batch': BoxBatchRoute,
  'locations/[id]': LocationDetailRoute,
  start: () => <Text>시작 화면</Text>, households: () => <Text>가족 공간 선택</Text>,
};

test('the items tab registers an item with a name and a place, opens it and returns to it after an edit', async () => {
  await renderRouter(routes, { initialUrl: '/items', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '물건 등록' }));
  await waitFor(() => expect(screen).toHavePathname('/items/new'));
  await fireEvent.changeText(await screen.findByLabelText('물건 이름'), '여권');
  await fireEvent.press(screen.getByRole('button', { name: '보관 장소 선택' }));
  await fireEvent.press(await screen.findByRole('button', { name: '집, 기타' }));
  await fireEvent.press(await screen.findByRole('button', { name: '저장' }));
  await fireEvent.press(await screen.findByRole('button', { name: '등록한 물건 보기' }));
  await waitFor(() => expect(screen).toHavePathname('/items/passport'));
  expect(await screen.findByRole('header', { name: '여권' })).toBeTruthy();
  expect(screen.getByText('위치: 집')).toBeTruthy();
  expect(await screen.findByText('아직 사진이 없어요. 사진은 꼭 넣지 않아도 돼요.')).toBeTruthy();
  expect(listPhotos).toHaveBeenCalledWith('synthetic-home', { kind: 'ITEM', id: 'passport' });

  await fireEvent.press(screen.getByRole('button', { name: '수정' }));
  await waitFor(() => expect(screen).toHavePathname('/items/edit'));
  expect(screen).toHaveSearchParams({ id: 'passport' });
  const name = await screen.findByLabelText('물건 이름');
  expect(name.props.value).toBe('여권');
  await fireEvent.changeText(name, '여권 (가족)');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/items/passport'));
  expect(updateItem).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'passport', expectedVersion: 1, name: '여권 (가족)' }), 'request');
  expect(await screen.findByRole('header', { name: '여권 (가족)' })).toBeTruthy();
});

test('LOC-003 lists the items stored there and adds an item with that place already chosen', async () => {
  stored = [];
  await createItem({ householdId: 'synthetic-home', locationId: 'house', name: '여권', category: 'DOCUMENT', quantity: '1', description: '', brand: '', modelName: '', purchaseDate: '', tags: '' }, 'seed');
  await renderRouter(routes, { initialUrl: '/locations/house', wrapper: Providers });
  expect(await screen.findByText('이곳에 1개')).toBeTruthy();
  expect(await screen.findByRole('button', { name: '앨범에서 사진 추가' })).toBeTruthy();
  expect(listPhotos).toHaveBeenCalledWith('synthetic-home', { kind: 'LOCATION', id: 'house' });
  expect(await screen.findByRole('button', { name: '여권, 서류·문구' })).toBeTruthy();
  expect(screen.getByText('하위 장소나 물건이 있어 지금은 삭제할 수 없어요. 먼저 다른 곳으로 옮기거나 삭제해 주세요.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '물건 추가' }));
  await waitFor(() => expect(screen).toHavePathname('/items/new'));
  expect(screen).toHaveSearchParams({ location: 'house' });
  expect(await screen.findByText('보관 장소: 집')).toBeTruthy();
});

test('ITM-004: the detail of a box opens batch registration with the box chosen, and saving returns to the box', async () => {
  stored = [];
  const box = { ...house, kind: 'BOX' as const };
  jest.mocked(getLocation).mockImplementation(async () => ({ ...box, item_count: stored.length, total_item_count: stored.length }));
  jest.mocked(createItemsInBox).mockImplementation(async (input) => {
    input.names.forEach((name, index) => stored.push({
      id: `batch-${index}`, location_id: input.locationId, name, category: input.category, quantity: 1, tags: [], version: 1,
      updated_at: '2026-12-11T01:00:00Z', location_path: [{ id: 'house', name: '집' }], description: null, brand: null, model_name: null,
      purchase_date: null, created_at: '2026-12-11T01:00:00Z', last_verified_at: '2026-12-11T01:00:00Z', last_verified_by: 'synthetic-account',
    }));
    return { household_id: input.householdId, location_id: input.locationId, count: input.names.length, item_ids: stored.map((row) => row.id) };
  });
  await renderRouter(routes, { initialUrl: '/locations/house', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '이 상자에 한꺼번에 등록' }));
  await waitFor(() => expect(screen).toHavePathname('/items/batch'));
  expect(screen).toHaveSearchParams({ location: 'house' });
  expect(await screen.findByText('상자: 집')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('이름 목록 (한 줄에 하나, 최대 50개)'), '양말\n장갑');
  await fireEvent.press(screen.getByRole('button', { name: '목록 분석' }));
  await fireEvent.press(screen.getByRole('button', { name: '2개 한꺼번에 저장' }));
  await waitFor(() => expect(screen).toHavePathname('/locations/house'));
  expect(await screen.findByText('이곳에 2개')).toBeTruthy();
  expect(await screen.findByRole('button', { name: '양말, 기타' })).toBeTruthy();
  // S22-I: each item is a chip in the place's "inside" card.
  expect(within(screen.getByTestId('location-inside')).getByText('양말')).toBeTruthy();
  expect(createItemsInBox).toHaveBeenCalledWith({ householdId: 'synthetic-home', locationId: 'house', names: ['양말', '장갑'], category: 'OTHER' }, 'request');
});

test('the items tab opens batch registration without a box; a place that is not a box is not preselected', async () => {
  await renderRouter(routes, { initialUrl: '/items', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '상자에 한꺼번에 등록' }));
  await waitFor(() => expect(screen).toHavePathname('/items/batch'));
  expect(await screen.findByText('물건을 담을 상자를 아직 고르지 않았어요.')).toBeTruthy();
  await renderRouter(routes, { initialUrl: '/items/batch?location=house', wrapper: Providers });
  expect(await screen.findByText('물건을 담을 상자를 아직 고르지 않았어요.')).toBeTruthy();
  expect(getLocation).toHaveBeenCalledWith('synthetic-home', 'house');
});

test('item routes require a signed-in account before reading any item', async () => {
  jest.mocked(getInitialSession).mockResolvedValue(null);
  await renderRouter(routes, { initialUrl: '/items/passport', wrapper: Providers });
  expect(await screen.findByText('시작 화면')).toBeTruthy();
  expect(screen).toHavePathname('/start');
  expect(getItem).not.toHaveBeenCalled();
});
