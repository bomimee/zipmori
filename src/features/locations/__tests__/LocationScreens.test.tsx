import { useState, type ReactElement } from 'react';
import { AppState, Pressable, Text, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { LocationBrowser } from '../LocationBrowser';
import { LocationDetail } from '../LocationDetail';
import { LocationForm } from '../LocationForm';
import {
  createLocation, createLocationRequestId, deleteLocation, getLocation, listLocations, updateLocation,
  type Location, type LocationPage, type LocationPathEntry,
} from '../locations';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('../locations', () => ({
  ...jest.requireActual('../locations'),
  listLocations: jest.fn(), getLocation: jest.fn(), createLocation: jest.fn(),
  updateLocation: jest.fn(), deleteLocation: jest.fn(), createLocationRequestId: jest.fn(),
}));

const household = 'home';
const entry = (location: Location): LocationPathEntry => ({ id: location.id, name: location.name });
function loc(id: string, name: string, path: LocationPathEntry[] = [], extra: Partial<Location> = {}): Location {
  return { id, parent_id: path.at(-1)?.id ?? null, name, kind: 'ROOM', description: null, version: 1, child_count: 0, item_count: 0, total_item_count: 0, path, ...extra };
}
const house = loc('house', '집', [], { kind: 'OTHER', child_count: 1 });
const room = loc('room', '안방', [entry(house)], { child_count: 1 });
const closet = loc('closet', '옷장', [entry(house), entry(room)], { kind: 'FURNITURE' });
const storage = loc('storage', '보관함', [], { kind: 'BOX' });
const page = (rows: Location[], next: LocationPage['next'] = null): LocationPage => ({ rows, next });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createLocationRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(listLocations).mockImplementation(async ({ parentId, query }) => {
    if (query) return page([closet].filter((row) => row.name.includes(query)));
    if (parentId === 'house') return page([room]);
    if (parentId === 'room') return page([closet]);
    return page([house, storage]);
  });
});
afterEach(() => { jest.restoreAllMocks(); });

test('LOC-001 browses levels, goes back up, searches across levels and adds at the current level', async () => {
  const onOpen = jest.fn();
  const onAdd = jest.fn();
  await show(<LocationBrowser householdId={household} mode={{ kind: 'browse', onOpen, onAdd }} />);
  expect(await screen.findByRole('button', { name: '집, 기타 · 하위 1곳' })).toBeTruthy();
  expect(screen.getByText('현재 위치: 최상위')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '집 안의 장소 보기' }));
  expect(await screen.findByRole('button', { name: '안방, 방 · 하위 1곳' })).toBeTruthy();
  expect(screen.getByText('현재 위치: 집')).toBeTruthy();
  expect(listLocations).toHaveBeenLastCalledWith({ householdId: household, parentId: 'house', query: '' });
  await fireEvent.press(screen.getByRole('button', { name: '장소 추가' }));
  expect(onAdd).toHaveBeenCalledWith({ id: 'house', trail: [entry(house)] });
  await fireEvent.press(screen.getByRole('button', { name: '안방, 방 · 하위 1곳' }));
  expect(onOpen).toHaveBeenCalledWith(room);

  await fireEvent.press(screen.getByRole('button', { name: '상위로 이동' }));
  expect(await screen.findByText('현재 위치: 최상위')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('장소 검색'), ' 옷 ');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByRole('button', { name: '옷장, 가구 · 집 › 안방' })).toBeTruthy();
  expect(screen.getByText("'옷' 검색 결과")).toBeTruthy();
  expect(screen.queryByRole('button', { name: '장소 추가' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '검색 지우기' }));
  expect(await screen.findByRole('button', { name: '집, 기타 · 하위 1곳' })).toBeTruthy();
});

test('LOC-001 select mode refuses the moving location, its descendants and full-depth locations', async () => {
  const deepPath = ['1', '2', '3', '4', '5'].map((id) => ({ id: `level-${id}`, name: `${id}단계` }));
  const deepest = loc('deepest', '6단계 상자', deepPath, { kind: 'BOX' });
  jest.mocked(listLocations).mockImplementation(async ({ parentId }) => (parentId === 'house' ? page([room]) : page([house, deepest])));
  const onSelect = jest.fn();
  await show(<LocationBrowser householdId={household} mode={{ kind: 'select', movingId: 'room', onSelect, onCancel: jest.fn() }} />);

  const full = await screen.findByRole('button', { name: '6단계 상자, 상자 · 6단계 장소라 하위에 둘 수 없어요' });
  await fireEvent.press(full);
  await fireEvent.press(screen.getByRole('button', { name: '집 안의 장소 보기' }));
  const moving = await screen.findByRole('button', { name: '안방, 방 · 하위 1곳 · 옮기는 장소 또는 그 안의 장소예요' });
  await fireEvent.press(moving);
  expect(screen.queryByRole('button', { name: '안방 안의 장소 보기' })).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', { name: '상위로 이동' }));
  await fireEvent.press(await screen.findByRole('button', { name: '집, 기타 · 하위 1곳' }));
  expect(onSelect).toHaveBeenLastCalledWith({ id: 'house', trail: [entry(house)] });
  await fireEvent.press(screen.getByRole('button', { name: '최상위에 두기' }));
  expect(onSelect).toHaveBeenLastCalledWith(null);
});

test('LOC-001 retries failures, ignores late responses for an earlier query and loads more', async () => {
  const late = deferred<LocationPage>();
  jest.mocked(listLocations)
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce(page([closet]))
    .mockResolvedValueOnce(page([house], { name: '집', id: 'house' }))
    .mockResolvedValueOnce(page([storage]));
  await show(<LocationBrowser householdId={household} mode={{ kind: 'browse', onOpen: jest.fn(), onAdd: jest.fn() }} />);
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  await fireEvent.changeText(screen.getByLabelText('장소 검색'), '옷장');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByRole('button', { name: '옷장, 가구 · 집 › 안방' })).toBeTruthy();
  late.resolve(page([storage]));
  await waitFor(() => expect(screen.queryByRole('button', { name: '보관함, 상자' })).toBeNull());
  expect(screen.getByRole('button', { name: '옷장, 가구 · 집 › 안방' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '검색 지우기' }));
  await fireEvent.press(await screen.findByRole('button', { name: '더 보기' }));
  expect(await screen.findByRole('button', { name: '보관함, 상자' })).toBeTruthy();
  expect(listLocations).toHaveBeenLastCalledWith({ householdId: household, parentId: null, query: '', after: { name: '집', id: 'house' } });
  expect(screen.getByRole('button', { name: '집, 기타 · 하위 1곳' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
});

test('LOC-002 validates, keeps the request UUID for an unchanged retry and keeps input while choosing a parent', async () => {
  const onSaved = jest.fn();
  jest.mocked(createLocation)
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce({ household_id: household, location_id: 'new-room', version: 1 });
  await show(<LocationForm householdId={household} initialParent={null} onSaved={onSaved} onCancel={jest.fn()} />);

  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(screen.getByText('장소 이름은 1~100자로 입력해 주세요.')).toBeTruthy();
  expect(screen.getByText('장소 유형을 선택해 주세요.')).toBeTruthy();
  expect(createLocation).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText('장소 이름'), ' 작은 방 ');
  await fireEvent.press(screen.getByRole('radio', { name: '방' }));
  expect(screen.getByRole('radio', { name: '방' }).props.accessibilityState).toMatchObject({ checked: true });
  await fireEvent.press(screen.getByRole('button', { name: '상위 장소 선택' }));
  await fireEvent.press(await screen.findByRole('button', { name: '집, 기타 · 하위 1곳' }));
  expect(await screen.findByText('상위 장소: 집')).toBeTruthy();
  expect(screen.getByLabelText('장소 이름').props.value).toBe(' 작은 방 ');

  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(createLocation).toHaveBeenCalledTimes(2));
  const sent = { householdId: household, parentId: 'house', name: '작은 방', kind: 'ROOM', description: '' };
  expect(jest.mocked(createLocation).mock.calls).toEqual([[sent, 'request-1'], [sent, 'request-1']]);

  await fireEvent.changeText(screen.getByLabelText('설명 (선택)'), '창가 쪽');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('new-room'));
  expect(createLocation).toHaveBeenLastCalledWith({ ...sent, description: '창가 쪽' }, 'request-2');
});

test('LOC-002 asks before discarding input and an edit conflict requires reloading the latest copy', async () => {
  const onCancel = jest.fn();
  const view = await show(<LocationForm householdId={household} initialParent={null} onSaved={jest.fn()} onCancel={onCancel} />);
  await fireEvent.changeText(screen.getByLabelText('장소 이름'), '창고');
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(screen.getByText('작성 중인 내용을 버릴까요?')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '계속 작성' }));
  expect(onCancel).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  await fireEvent.press(screen.getByRole('button', { name: '버리고 나가기' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  await view.unmount();

  const onReload = jest.fn();
  const edited = loc('room', '안방', [entry(house)], { version: 2 });
  jest.mocked(updateLocation).mockRejectedValue({ code: 'PT409', message: 'LOCATION_CHANGED' });
  await show(<LocationForm householdId={household} location={edited} initialParent={{ id: 'house', trail: [entry(house)] }}
    onSaved={jest.fn()} onCancel={onCancel} onReload={onReload} onDeleted={jest.fn()} />);
  expect(screen.getByText('상위 장소: 집')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(onCancel).toHaveBeenCalledTimes(2);
  await fireEvent.changeText(screen.getByLabelText('장소 이름'), '큰방');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('다른 가족이 먼저 이 장소를 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(updateLocation).toHaveBeenCalledWith({
    householdId: household, parentId: 'house', name: '큰방', kind: 'ROOM', description: '', locationId: 'room', expectedVersion: 2,
  }, 'request-1');
  expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.press(screen.getByRole('button', { name: '최신 내용 다시 불러오기' }));
  expect(onReload).toHaveBeenCalledTimes(1);
});

test('LOC-003 moves with the current version, reports a refused move and re-reads the location', async () => {
  const current = loc('room', '안방', [entry(house)], { version: 3, description: '남쪽 방' });
  jest.mocked(getLocation).mockResolvedValue(current);
  jest.mocked(listLocations).mockImplementation(async ({ parentId }) => (parentId === 'room' ? page([]) : page([house, storage])));
  jest.mocked(updateLocation)
    .mockRejectedValueOnce({ code: '22023', message: 'LOCATION_CYCLE' })
    .mockResolvedValueOnce({ household_id: household, location_id: 'room', version: 4 });
  await show(<LocationDetail householdId={household} locationId="room" onOpen={jest.fn()} onAddChild={jest.fn()} onEdit={jest.fn()} onClose={jest.fn()} />);
  expect(await screen.findByRole('button', { name: '위쪽 장소 집' })).toBeTruthy();
  expect(screen.getByLabelText('지금 장소 안방, 방')).toBeTruthy();
  expect(screen.getByText('남쪽 방')).toBeTruthy();
  expect(await screen.findByText('아직 하위 장소가 없어요.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '장소 이동' }));
  await fireEvent.press(await screen.findByRole('button', { name: '보관함, 상자' }));
  expect(await screen.findByText('옮길 장소 안에 있는 곳으로는 옮길 수 없어요. 다른 상위 장소를 선택해 주세요.')).toBeTruthy();
  expect(getLocation).toHaveBeenCalledTimes(1);

  await fireEvent.press(screen.getByRole('button', { name: '장소 이동' }));
  await fireEvent.press(await screen.findByRole('button', { name: '보관함, 상자' }));
  expect(await screen.findByText("'안방'을(를) 보관함(으)로 옮겼어요.")).toBeTruthy();
  const move = { householdId: household, locationId: 'room', expectedVersion: 3, parentId: 'storage', name: '안방', kind: 'ROOM', description: '남쪽 방' };
  expect(jest.mocked(updateLocation).mock.calls).toEqual([[move, 'request-1'], [move, 'request-1']]);
  await waitFor(() => expect(getLocation).toHaveBeenCalledTimes(2));
});

test('S22-I LOC-003 shows the path as chips, and what is inside in one card: places as tiles, then the items kept there', async () => {
  const onOpen = jest.fn();
  const deep = loc('shelf', '2층 칸', [entry(house), entry(room)], { kind: 'SHELF', child_count: 1, item_count: 2, total_item_count: 5 });
  jest.mocked(getLocation).mockResolvedValue(deep);
  jest.mocked(listLocations).mockResolvedValue(page([loc('basket', '바구니', [entry(house), entry(room), entry(deep)], { kind: 'BOX', child_count: 2, total_item_count: 3 })]));
  await show(<LocationDetail householdId={household} locationId="shelf" onOpen={onOpen} onAddChild={jest.fn()} onEdit={jest.fn()} onClose={jest.fn()}
    renderItems={() => <Text>여기 둔 물건</Text>} />);

  // From the top down: each upper place opens; the place itself is the last chip and no button.
  expect((await screen.findAllByRole('button', { name: /^위쪽 장소 / })).map((chip) => chip.props.accessibilityLabel)).toEqual(['위쪽 장소 집', '위쪽 장소 안방']);
  await fireEvent.press(screen.getByRole('button', { name: '위쪽 장소 안방' }));
  expect(onOpen).toHaveBeenLastCalledWith({ id: 'room', name: '안방' });
  expect(screen.getByLabelText('지금 장소 2층 칸, 선반')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /지금 장소/ })).toBeNull();

  // Inside: a tile per place, read with the words the list row used to say; the items share the card.
  const inside = within(screen.getByTestId('location-inside'));
  expect(inside.getByText('2층 칸 안에')).toBeTruthy();
  const tile = await inside.findByRole('button', { name: '바구니, 상자 · 하위 2곳 · 물건 3개' });
  expect(inside.getByText('안쪽 2곳')).toBeTruthy();
  expect(inside.getByText('물건 3')).toBeTruthy();
  await fireEvent.press(tile);
  expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'basket' }));
  expect(inside.getByText('여기 둔 물건')).toBeTruthy();
  expect(inside.getByRole('button', { name: '하위 장소 추가' })).toBeTruthy();
});

// Stands in for the photo section: it counts presses, so a remount shows as a count back at 0.
function PhotoStandIn() {
  const [count, setCount] = useState(0);
  return <Pressable accessibilityRole="button" onPress={() => setCount(count + 1)}><Text>{`사진 칸 ${count}`}</Text></Pressable>;
}

test('S22-J LOC-003 shows the photos first and keeps the screen while the place is read again after a foreground return', async () => {
  const returns: ((state: AppStateStatus) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
    returns.push(handler);
    return { remove: jest.fn() };
  });
  const again = deferred<Location>();
  jest.mocked(getLocation).mockResolvedValueOnce(room).mockReturnValueOnce(again.promise);
  jest.mocked(listLocations).mockResolvedValue(page([]));
  await show(<LocationDetail householdId={household} locationId="room" onOpen={jest.fn()} onAddChild={jest.fn()} onEdit={jest.fn()} onClose={jest.fn()}
    renderPhotos={() => <PhotoStandIn />} />);

  // The photos come before the path chips and the title.
  await screen.findByText('사진 칸 0');
  const tree = JSON.stringify(screen.toJSON());
  expect(tree.indexOf('사진 칸 0')).toBeLessThan(tree.indexOf('위쪽 장소 집'));
  await fireEvent.press(screen.getByRole('button', { name: '사진 칸 0' }));

  // Picking a photo sends the app to the background; coming back reads the place again. The screen stays meanwhile,
  // so whatever the photo section was doing (an upload) carries on and shows its result.
  await act(async () => { returns.forEach((handler) => handler('active')); });
  expect(getLocation).toHaveBeenCalledTimes(2);
  expect(screen.getByText('사진 칸 1')).toBeTruthy();
  expect(screen.getByLabelText('지금 장소 안방, 방')).toBeTruthy();
  await act(async () => { again.resolve({ ...room, description: '새로 읽은 설명' }); });
  expect(await screen.findByText('새로 읽은 설명')).toBeTruthy();
  expect(screen.getByText('사진 칸 1')).toBeTruthy();
});

test('S22-J a place that failed to load still shows loading when retried, and another place never shows the last one', async () => {
  const retry = deferred<Location>();
  const other = deferred<Location>();
  jest.mocked(getLocation).mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(retry.promise).mockReturnValueOnce(other.promise);
  jest.mocked(listLocations).mockResolvedValue(page([]));
  const props = { householdId: household, onOpen: jest.fn(), onAddChild: jest.fn(), onEdit: jest.fn(), onClose: jest.fn() };
  const view = await show(<LocationDetail {...props} locationId="room" />);
  await fireEvent.press(await screen.findByRole('button', { name: '다시 시도' }));
  expect(screen.getByRole('progressbar', { name: '불러오는 중' })).toBeTruthy();
  await act(async () => { retry.resolve(room); });
  expect(await screen.findByLabelText('지금 장소 안방, 방')).toBeTruthy();

  await view.rerender(<SafeAreaProvider initialMetrics={{
    frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
  }}><LocationDetail {...props} locationId="closet" /></SafeAreaProvider>);
  expect(screen.queryByLabelText('지금 장소 안방, 방')).toBeNull();
  expect(screen.getByRole('progressbar', { name: '불러오는 중' })).toBeTruthy();
  await act(async () => { other.resolve(closet); });
  expect(await screen.findByLabelText('지금 장소 옷장, 가구')).toBeTruthy();
});

test('LOC-003 blocks deleting a location with children, confirms other deletes and leaves a missing location', async () => {
  const onClose = jest.fn();
  jest.mocked(getLocation).mockResolvedValueOnce(room);
  const first = await show(<LocationDetail householdId={household} locationId="room" onOpen={jest.fn()} onAddChild={jest.fn()} onEdit={jest.fn()} onClose={onClose} />);
  expect(await screen.findByText('하위 장소나 물건이 있어 지금은 삭제할 수 없어요. 먼저 다른 곳으로 옮기거나 삭제해 주세요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '장소 삭제' })).toBeNull();
  expect(await screen.findByRole('button', { name: '옷장, 가구' })).toBeTruthy();
  await first.unmount();

  jest.mocked(getLocation).mockResolvedValueOnce(closet);
  jest.mocked(deleteLocation).mockResolvedValue({ household_id: household, location_id: 'closet', version: 2, deleted: true });
  const second = await show(<LocationDetail householdId={household} locationId="closet" onOpen={jest.fn()} onAddChild={jest.fn()} onEdit={jest.fn()} onClose={onClose} />);
  await fireEvent.press(await screen.findByRole('button', { name: '장소 삭제' }));
  expect(screen.getByText("'옷장'을(를) 삭제할까요? 삭제하면 장소 목록에서 사라져요.")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(deleteLocation).toHaveBeenCalledWith({ householdId: household, locationId: 'closet', expectedVersion: 1 }, 'request-1');
  await second.unmount();

  jest.mocked(getLocation).mockRejectedValueOnce({ code: 'PT404', message: 'NOT_FOUND' });
  await show(<LocationDetail householdId={household} locationId="gone" onOpen={jest.fn()} onAddChild={jest.fn()} onEdit={jest.fn()} onClose={onClose} />);
  expect(await screen.findByText('장소를 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '보관 장소 목록으로' }));
  expect(onClose).toHaveBeenCalledTimes(2);
});
