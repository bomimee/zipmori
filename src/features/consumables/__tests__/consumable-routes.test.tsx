import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Home from '../../../../app/(tabs)';
import Items from '../../../../app/(tabs)/items';
import ItemDetailRoute from '../../../../app/items/[id]';
import NewItemRoute from '../../../../app/items/new';
import ConsumablesRoute from '../../../../app/consumables';
import NewConsumableRoute from '../../../../app/consumables/new';
import EditConsumableRoute from '../../../../app/consumables/edit';
import ConsumableDetailRoute from '../../../../app/consumables/[id]';
import NewTaskRoute from '../../../../app/tasks/new';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { createItem, getItem, listItems, type Item } from '@/features/items/items';
import { getLocation, listLocations, type Location } from '@/features/locations/locations';
import { addMonths, formatDay, householdToday } from '@/shared/dates';
import {
  createConsumable, getConsumable, listConsumables, nextReplaceDate, updateConsumable, type Consumable,
} from '../consumables';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
  listHouseholdMembers: jest.fn().mockResolvedValue([{ household_id: 'synthetic-home', user_id: 'synthetic-account', role: 'ADMIN', joined_at: '2026-01-01T00:00:00Z' }]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/features/photos/photos', () => ({ ...jest.requireActual('@/features/photos/photos'), listPhotos: jest.fn(async () => []) }));
jest.mock('@/features/locations/locations', () => ({ ...jest.requireActual('@/features/locations/locations'), listLocations: jest.fn(), getLocation: jest.fn() }));
jest.mock('@/features/items/items', () => ({
  ...jest.requireActual('@/features/items/items'),
  listItems: jest.fn(), getItem: jest.fn(), createItem: jest.fn(), createItemRequestId: jest.fn(() => 'item-request'),
}));
jest.mock('../consumables', () => ({
  ...jest.requireActual('../consumables'),
  listConsumables: jest.fn(), getConsumable: jest.fn(), listConsumableReplacements: jest.fn(async () => []), createConsumable: jest.fn(),
  updateConsumable: jest.fn(), createConsumableRequestId: jest.fn(() => 'request'),
}));

const today = householdToday();
const house: Location = { id: 'house', parent_id: null, name: '집', kind: 'OTHER', description: null, version: 1, child_count: 0, item_count: 0, total_item_count: 0, path: [] };
const purifier: Item = {
  id: 'purifier', location_id: 'house', name: '공기청정기', category: 'APPLIANCE', quantity: 1, tags: [], version: 1,
  updated_at: '2026-12-11T01:00:00Z', location_path: [{ id: 'house', name: '집' }], description: null, brand: null, model_name: null,
  purchase_date: null, created_at: '2026-12-11T01:00:00Z', last_verified_at: '2026-12-11T01:00:00Z', last_verified_by: 'synthetic-account',
};
// A minimal stand-in for the server: what was saved is what the next read returns.
let items: Item[] = [];
let stored: Consumable[] = [];
beforeEach(() => {
  items = [purifier];
  stored = [];
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(listLocations).mockImplementation(async ({ parentId }) => ({ rows: parentId ? [] : [house], next: null }));
  jest.mocked(getLocation).mockResolvedValue(house);
  jest.mocked(listItems).mockImplementation(async () => ({ rows: items.map((row) => ({ ...row, total_count: items.length })), next: null }));
  jest.mocked(getItem).mockImplementation(async (_household, id) => {
    const row = items.find((entry) => entry.id === id);
    if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
    return row;
  });
  jest.mocked(createItem).mockImplementation(async (input) => {
    items.push({ ...purifier, id: 'faucet', name: input.name.trim() });
    return { household_id: input.householdId, item_id: 'faucet', version: 1 };
  });
  jest.mocked(listConsumables).mockImplementation(async ({ itemId }) => {
    const rows = stored.filter((row) => !itemId || row.item_id === itemId);
    return { rows: rows.map((row) => ({ ...row, total_count: rows.length, due_count: 0 })), next: null };
  });
  jest.mocked(getConsumable).mockImplementation(async (_household, id) => {
    const row = stored.find((entry) => entry.consumable_id === id);
    if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
    return row;
  });
  jest.mocked(createConsumable).mockImplementation(async (input) => {
    const next = nextReplaceDate(input.lastReplacedOn, Number(input.cycleValue), input.cycleUnit);
    stored.push({
      consumable_id: 'c-1', item_id: input.item!.id, item_name: input.item!.name, location_id: 'house', location_path: [{ id: 'house', name: '집' }],
      name: input.name.trim(), last_replaced_on: input.lastReplacedOn, next_replace_on: next, cycle_value: Number(input.cycleValue),
      cycle_unit: input.cycleUnit, status: 'NORMAL', days_left: 90, assignee_id: input.assignee, reminder_to: input.assignee ?? 'synthetic-account',
      reminders: input.reminders, model_number: null,
      purchase_url: null, description: null, round: 1, created_by: 'synthetic-account', created_at: '2026-12-11T01:00:00Z',
      updated_at: '2026-12-11T01:00:00Z', version: 1,
    });
    return { household_id: input.householdId, consumable_id: 'c-1', version: 1, next_replace_on: next, round: 1, reminders_scheduled: 2 };
  });
  jest.mocked(updateConsumable).mockImplementation(async (input) => {
    stored = stored.map((row) => (row.consumable_id === input.consumableId ? { ...row, name: input.name.trim(), version: row.version + 1 } : row));
    return { household_id: input.householdId, consumable_id: input.consumableId, version: input.expectedVersion + 1, next_replace_on: today, rescheduled: false };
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
  'items/[id]': ItemDetailRoute, 'items/new': NewItemRoute, 'consumables/index': ConsumablesRoute, 'consumables/new': NewConsumableRoute,
  'consumables/edit': EditConsumableRoute, 'consumables/[id]': ConsumableDetailRoute, 'tasks/new': NewTaskRoute,
  start: () => <Text>시작 화면</Text>, households: () => <Text>가족 공간 선택</Text>,
};

test('the items tab opens CNS-001, adds a consumable for a chosen item, opens it and returns to it after an edit', async () => {
  await renderRouter(routes, { initialUrl: '/items', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '소모품 교체 관리' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables'));
  expect(await screen.findByText('아직 소모품이 없어요. 필터·칫솔처럼 바꿔 줄 것을 추가해 보세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '소모품 추가' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/new'));
  await fireEvent.press(await screen.findByRole('button', { name: '물건 선택' }));
  await fireEvent.press(await screen.findByRole('button', { name: /^공기청정기, / }));
  await fireEvent.changeText(await screen.findByLabelText('소모품 이름 (예: 정수기 필터)'), '헤파 필터');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/c-1'));
  expect(createConsumable).toHaveBeenCalledWith(expect.objectContaining({
    householdId: 'synthetic-home', item: { id: 'purifier', name: '공기청정기' }, name: '헤파 필터', lastReplacedOn: today, cycleValue: '3', cycleUnit: 'MONTH',
  }), 'request');
  expect(await screen.findByRole('header', { name: '헤파 필터' })).toBeTruthy();
  expect(screen.getByText('교체 주기: 3개월마다')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '설정 변경' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/edit'));
  expect(screen).toHaveSearchParams({ id: 'c-1' });
  const name = await screen.findByLabelText('소모품 이름 (예: 정수기 필터)');
  expect(name.props.value).toBe('헤파 필터');
  await fireEvent.changeText(name, '헤파 필터 (거실)');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/c-1'));
  expect(updateConsumable).toHaveBeenCalledWith(expect.objectContaining({ consumableId: 'c-1', expectedVersion: 1, name: '헤파 필터 (거실)' }), 'request');
  expect(await screen.findByRole('header', { name: '헤파 필터 (거실)' })).toBeTruthy();

  // CNS003_BTN_OpenItem, and ITM003_LinkedConsumables leads back.
  await fireEvent.press(screen.getByRole('button', { name: '관련 물건: 공기청정기' }));
  await waitFor(() => expect(screen).toHavePathname('/items/purifier'));
  expect(await screen.findByRole('header', { name: '연결 소모품' })).toBeTruthy();
  await fireEvent.press(await screen.findByRole('button', { name: /^헤파 필터 \(거실\), / }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/c-1'));
  await fireEvent.press(await screen.findByRole('button', { name: '교체 할 일 만들기' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/new'));
  expect(screen).toHaveSearchParams({ item: 'purifier' });
  expect(await screen.findByText('관련 물건: 공기청정기')).toBeTruthy();
});

test('ITM003_BTN_AddConsumable starts CNS-002 with the item; an item that is gone can be swapped for another', async () => {
  await renderRouter(routes, { initialUrl: '/items/purifier', wrapper: Providers });
  expect(await screen.findByText('이 물건의 소모품이 없어요. 필터처럼 갈아 줄 부품을 등록해 보세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '이 물건의 소모품 등록' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/new'));
  expect(screen).toHaveSearchParams({ item: 'purifier' });
  expect(await screen.findByText('관련 물건: 공기청정기')).toBeTruthy();
  expect(screen.getByText(`다음 교체일: ${formatDay(addMonths(today, 3), today)} (최근 교체일 + 주기, 없는 날짜는 그달 말일)`)).toBeTruthy();
});

test('a consumable link to an item that is gone offers to pick another one', async () => {
  await renderRouter(routes, { initialUrl: '/consumables/new?item=gone', wrapper: Providers });
  expect(await screen.findByText('물건을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '다른 물건을 골라 등록하기' }));
  expect(await screen.findByText('관련 물건을 아직 고르지 않았어요.')).toBeTruthy();
});

test('S23-C a link with an item keeps the name and cycle it came with, and they are what is saved', async () => {
  await renderRouter(routes, { initialUrl: '/consumables/new?item=purifier&name=%ED%97%A4%ED%8C%8C%20%ED%95%84%ED%84%B0&cycle=6&unit=MONTH', wrapper: Providers });
  expect(await screen.findByText('관련 물건: 공기청정기')).toBeTruthy();
  expect(screen.getByLabelText('소모품 이름 (예: 정수기 필터)').props.value).toBe('헤파 필터');
  expect(screen.getByLabelText('교체 주기 (1~999)').props.value).toBe('6');
  expect(screen.getByText(`다음 교체일: ${formatDay(addMonths(today, 6), today)} (최근 교체일 + 주기, 없는 날짜는 그달 말일)`)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/c-1'));
  expect(createConsumable).toHaveBeenCalledWith(expect.objectContaining({
    item: { id: 'purifier', name: '공기청정기' }, name: '헤파 필터', lastReplacedOn: today, cycleValue: '6', cycleUnit: 'MONTH',
  }), 'request');
});

test('S23-C the name and cycle of a link stay when its item is gone and another is to be picked', async () => {
  await renderRouter(routes, { initialUrl: '/consumables/new?item=gone&name=%EC%B9%AB%EC%86%94&cycle=2&unit=WEEK', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '다른 물건을 골라 등록하기' }));
  expect(await screen.findByText('관련 물건을 아직 고르지 않았어요.')).toBeTruthy();
  expect(screen.getByLabelText('소모품 이름 (예: 정수기 필터)').props.value).toBe('칫솔');
  expect(screen.getByLabelText('교체 주기 (1~999)').props.value).toBe('2');
  expect(screen.getByRole('radio', { name: '주', checked: true })).toBeTruthy();
});

test('ITM002_BTN_AddConsumable goes from a saved item straight to CNS-002 for it', async () => {
  await renderRouter(routes, { initialUrl: '/items/new?location=house', wrapper: Providers });
  await fireEvent.changeText(await screen.findByLabelText('물건 이름'), '주방 수전');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await fireEvent.press(await screen.findByRole('button', { name: '이 물건의 소모품 등록' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/new'));
  expect(screen).toHaveSearchParams({ item: 'faucet' });
  expect(await screen.findByText('관련 물건: 주방 수전')).toBeTruthy();
});

test('a missing consumable leaves for the list', async () => {
  await renderRouter(routes, { initialUrl: '/consumables/gone', wrapper: Providers });
  expect(await screen.findByText('소모품을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '소모품 목록으로' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables'));
});
