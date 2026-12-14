import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Home from '../../../../app/(tabs)';
import Items from '../../../../app/(tabs)/items';
import LocationsRoute from '../../../../app/locations';
import LocationDetailRoute from '../../../../app/locations/[id]';
import NewLocationRoute from '../../../../app/locations/new';
import EditLocationRoute from '../../../../app/locations/edit';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { createLocation, getLocation, listLocations, updateLocation, type Location } from '../locations';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
// The items tab and LOC-003 also list items; none exist in these scenarios.
jest.mock('@/features/items/items', () => ({
  ...jest.requireActual('@/features/items/items'),
  listItems: jest.fn(async () => ({ rows: [], next: null })),
}));
// ITM-003 and LOC-003 list photos; none exist in these scenarios.
jest.mock('@/features/photos/photos', () => ({
  ...jest.requireActual('@/features/photos/photos'),
  listPhotos: jest.fn(async () => []),
}));
jest.mock('../locations', () => ({
  ...jest.requireActual('../locations'),
  listLocations: jest.fn(), getLocation: jest.fn(), createLocation: jest.fn(), updateLocation: jest.fn(), createLocationRequestId: jest.fn(() => 'request'),
}));

// A minimal stand-in for the server: what was saved is what the next read returns.
let stored: Location[] = [];
beforeEach(() => {
  stored = [{ id: 'house', parent_id: null, name: '집', kind: 'OTHER', description: null, version: 1, child_count: 0, item_count: 0, total_item_count: 0, path: [] }];
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(listLocations).mockImplementation(async ({ parentId }) => ({ rows: stored.filter((row) => row.parent_id === (parentId ?? null)), next: null }));
  jest.mocked(getLocation).mockImplementation(async (_household, id) => {
    const row = stored.find((location) => location.id === id);
    if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
    return row;
  });
  jest.mocked(createLocation).mockImplementation(async (input) => {
    stored.push({ id: 'living', parent_id: input.parentId, name: input.name, kind: input.kind as Location['kind'], description: null, version: 1, child_count: 0, item_count: 0, total_item_count: 0, path: [] });
    return { household_id: input.householdId, location_id: 'living', version: 1 };
  });
  jest.mocked(updateLocation).mockImplementation(async (input) => {
    stored = stored.map((row) => (row.id === input.locationId ? { ...row, name: input.name, version: row.version + 1 } : row));
    return { household_id: input.householdId, location_id: input.locationId, version: input.expectedVersion + 1 };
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
  'locations/index': LocationsRoute, 'locations/[id]': LocationDetailRoute,
  'locations/new': NewLocationRoute, 'locations/edit': EditLocationRoute,
  start: () => <Text>시작 화면</Text>, households: () => <Text>가족 공간 선택</Text>,
};

test('the items tab opens storage locations; a new location opens its detail and an edit returns to the re-read detail', async () => {
  await renderRouter(routes, { initialUrl: '/items', wrapper: Providers });
  expect(await screen.findByText('아직 등록된 물건이 없어요. 이름과 보관 장소만으로 첫 물건을 등록해 보세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '보관 장소' }));
  await waitFor(() => expect(screen).toHavePathname('/locations'));
  expect(await screen.findByRole('button', { name: '집, 기타' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '장소 추가' }));
  await waitFor(() => expect(screen).toHavePathname('/locations/new'));
  await fireEvent.changeText(await screen.findByLabelText('장소 이름'), '거실');
  await fireEvent.press(screen.getByRole('radio', { name: '방' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/locations/living'));
  expect(createLocation).toHaveBeenCalledWith({ householdId: 'synthetic-home', parentId: null, name: '거실', kind: 'ROOM', description: '' }, 'request');
  expect(await screen.findByRole('header', { name: '거실' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '수정' }));
  await waitFor(() => expect(screen).toHavePathname('/locations/edit'));
  expect(screen).toHaveSearchParams({ id: 'living' });
  const name = await screen.findByLabelText('장소 이름');
  expect(name.props.value).toBe('거실');
  await fireEvent.changeText(name, '큰 거실');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/locations/living'));
  expect(updateLocation).toHaveBeenCalledWith(expect.objectContaining({ locationId: 'living', expectedVersion: 1, name: '큰 거실' }), 'request');
  expect(await screen.findByRole('header', { name: '큰 거실' })).toBeTruthy();
});

test('location routes require a signed-in account before reading any location', async () => {
  jest.mocked(getInitialSession).mockResolvedValue(null);
  await renderRouter(routes, { initialUrl: '/locations', wrapper: Providers });
  expect(await screen.findByText('시작 화면')).toBeTruthy();
  expect(screen).toHavePathname('/start');
  expect(listLocations).not.toHaveBeenCalled();
});
