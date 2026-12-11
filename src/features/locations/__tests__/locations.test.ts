import { supabase } from '@/lib/supabase';
import {
  createLocation, deleteLocation, formatLocationTrail, getLocation, isInsideLocation, isStaleLocationError,
  listLocations, locationErrorMessage, updateLocation, validateLocationDraft, type Location,
} from '../locations';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const row = (id: string, name: string, path: Location['path'] = []): Location => ({
  id, parent_id: path.at(-1)?.id ?? null, name, kind: 'ROOM', description: null, version: 1, child_count: 0, item_count: 0, total_item_count: 0, path,
});

test('create and update send trimmed values, null empty descriptions and keep the supplied request UUID', async () => {
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: { household_id: 'home', location_id: 'room', version: 1 }, error: null } as never);
  const draft = { householdId: 'home', parentId: null, name: ' 안방 ', kind: 'ROOM' as const, description: '   ' };
  await createLocation(draft, 'same-request');
  await createLocation(draft, 'same-request');
  expect(supabase!.rpc).toHaveBeenNthCalledWith(1, 'create_location', {
    p_request_id: 'same-request', p_household_id: 'home', p_parent_id: null, p_name: '안방', p_kind: 'ROOM', p_description: null,
  });
  expect(jest.mocked(supabase!.rpc).mock.calls[1]).toEqual(jest.mocked(supabase!.rpc).mock.calls[0]);

  await updateLocation({ householdId: 'home', locationId: 'room', expectedVersion: 3, parentId: 'house', name: '큰방', kind: 'ROOM', description: ' 남쪽 ' }, 'edit');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('update_location', {
    p_request_id: 'edit', p_household_id: 'home', p_location_id: 'room', p_expected_version: 3,
    p_parent_id: 'house', p_name: '큰방', p_kind: 'ROOM', p_description: '남쪽',
  });
  await deleteLocation({ householdId: 'home', locationId: 'room', expectedVersion: 4 }, 'remove');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('delete_location', {
    p_request_id: 'remove', p_household_id: 'home', p_location_id: 'room', p_expected_version: 4,
  });
});

test('lists request 50 rows and continue after the last (name, id) only when a page is full', async () => {
  const full = Array.from({ length: 50 }, (_, index) => row(`id-${index}`, `장소 ${index}`));
  jest.mocked(supabase!.rpc)
    .mockResolvedValueOnce({ data: full, error: null } as never)
    .mockResolvedValueOnce({ data: [row('last', '마지막')], error: null } as never);
  const first = await listLocations({ householdId: 'home', query: '  ' });
  expect(supabase!.rpc).toHaveBeenLastCalledWith('list_locations', {
    p_household_id: 'home', p_parent_id: null, p_query: null, p_after_name: null, p_after_id: null, p_limit: 50,
  });
  expect(first.next).toEqual({ name: '장소 49', id: 'id-49' });
  const second = await listLocations({ householdId: 'home', parentId: 'room', query: ' 상자 ', after: first.next });
  expect(supabase!.rpc).toHaveBeenLastCalledWith('list_locations', {
    p_household_id: 'home', p_parent_id: 'room', p_query: '상자', p_after_name: '장소 49', p_after_id: 'id-49', p_limit: 50,
  });
  expect(second).toEqual({ rows: [row('last', '마지막')], next: null });
});

test('a missing location and server errors become safe Korean messages', async () => {
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: [], error: null } as never);
  const missing = await getLocation('home', 'gone').catch((error: unknown) => error);
  expect(missing).toEqual({ code: 'PT404', message: 'NOT_FOUND' });
  expect(isStaleLocationError(missing)).toBe(true);

  expect(locationErrorMessage({ code: '22023', message: 'LOCATION_CYCLE' })).toContain('안에 있는 곳으로는 옮길 수 없어요');
  expect(locationErrorMessage({ code: '22023', message: 'LOCATION_TOO_DEEP' })).toContain('6단계');
  expect(locationErrorMessage({ code: '22023', message: 'LOCATION_NOT_EMPTY' })).toContain('하위 장소나 물건이 있어');
  expect(locationErrorMessage({ code: 'PT404', message: 'PARENT_NOT_FOUND' })).toContain('상위 장소를 다시 선택');
  expect(isStaleLocationError({ code: 'PT404', message: 'PARENT_NOT_FOUND' })).toBe(false);
  expect(locationErrorMessage({ code: 'PT409', message: 'LOCATION_CHANGED' })).toContain('최신 내용');
  expect(locationErrorMessage({ code: '42501', message: 'FORBIDDEN' })).toContain('권한');
  expect(locationErrorMessage(new TypeError('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(locationErrorMessage(new Error('Supabase is not configured'))).toBe('가족 공간 서버 설정이 아직 준비되지 않았어요.');
  expect(locationErrorMessage({ code: 'XX000', message: 'internal detail' })).not.toContain('internal');
});

test('draft validation counts characters as the server does', () => {
  expect(validateLocationDraft({ name: '   ', kind: '', description: '' })).toEqual({
    name: '장소 이름은 1~100자로 입력해 주세요.', kind: '장소 유형을 선택해 주세요.',
  });
  // 100 emoji are 200 UTF-16 units but 100 characters for PostgreSQL.
  expect(validateLocationDraft({ name: '📦'.repeat(100), kind: 'BOX', description: '가'.repeat(1000) })).toEqual({});
  expect(validateLocationDraft({ name: '📦'.repeat(101), kind: 'BOX', description: '가'.repeat(1001) })).toEqual({
    name: '장소 이름은 1~100자로 입력해 주세요.', description: '설명은 1000자 이하로 입력해 주세요.',
  });
});

test('paths format from the top level and a moving location excludes itself and its descendants', () => {
  const house = { id: 'house', name: '집' };
  const room = { id: 'room', name: '안방' };
  expect(formatLocationTrail([])).toBe('최상위');
  expect(formatLocationTrail([house, room])).toBe('집 › 안방');
  expect(isInsideLocation(row('room', '안방', [house]), 'room')).toBe(true);
  expect(isInsideLocation(row('drawer', '서랍', [house, room]), 'room')).toBe(true);
  expect(isInsideLocation(row('house', '집'), 'room')).toBe(false);
  expect(isInsideLocation(row('room', '안방', [house]), undefined)).toBe(false);
});
