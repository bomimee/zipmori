import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  createLocation, createLocationRequestId, getLocation, listLocations, type Location, type LocationPage,
} from '@/features/locations/locations';
import { addDays, householdToday } from '@/shared/dates';
import { ItemDetail } from '../ItemDetail';
import { ItemForm } from '../ItemForm';
import { ItemList, type ItemListMode } from '../ItemList';
import {
  createItem, createItemRequestId, deleteItem, getItem, listItems, moveItem, updateItem, verifyItemLocation,
  type Item, type ItemPage, type ItemSummary,
} from '../items';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../items', () => ({
  ...jest.requireActual('../items'),
  listItems: jest.fn(), getItem: jest.fn(), createItem: jest.fn(), updateItem: jest.fn(), moveItem: jest.fn(),
  verifyItemLocation: jest.fn(), deleteItem: jest.fn(), createItemRequestId: jest.fn(),
}));
jest.mock('@/features/locations/locations', () => ({
  ...jest.requireActual('@/features/locations/locations'),
  listLocations: jest.fn(), getLocation: jest.fn(), createLocation: jest.fn(), createLocationRequestId: jest.fn(),
}));

const household = 'home';
function loc(id: string, name: string, path: Location['path'] = [], extra: Partial<Location> = {}): Location {
  return { id, parent_id: path.at(-1)?.id ?? null, name, kind: 'ROOM', description: null, version: 1, child_count: 0, item_count: 0, total_item_count: 0, path, ...extra };
}
const living = loc('living', '거실', [], { child_count: 1, total_item_count: 2 });
const cabinet = loc('cabinet', '수납장', [{ id: 'living', name: '거실' }], { kind: 'FURNITURE', item_count: 1, total_item_count: 1 });
const garage = loc('garage', '차고');
const livingPlace = { id: 'living', trail: [{ id: 'living', name: '거실' }] };
const cabinetPlace = { id: 'cabinet', trail: [{ id: 'living', name: '거실' }, { id: 'cabinet', name: '수납장' }] };
const garagePlace = { id: 'garage', trail: [{ id: 'garage', name: '차고' }] };
function summary(id: string, name: string, extra: Partial<ItemSummary> = {}): ItemSummary {
  return {
    id, location_id: 'living', name, category: 'OTHER', quantity: 1, tags: [], version: 1, updated_at: '2026-12-11T01:00:00+00:00',
    location_path: livingPlace.trail, total_count: 2, ...extra,
  };
}
function item(extra: Partial<Item> = {}): Item {
  return {
    id: 'remote', location_id: 'living', name: '리모컨', category: 'APPLIANCE', quantity: 1, tags: ['거실'], version: 2,
    updated_at: '2026-12-11T01:00:00+00:00', location_path: livingPlace.trail, description: null, brand: '맑음전자', model_name: null,
    purchase_date: null, created_at: '2026-12-10T01:00:00+00:00', last_verified_at: '2026-12-10T01:00:00+00:00',
    last_verified_by: 'other-account-id', ...extra,
  };
}
const itemPage = (rows: ItemSummary[], next: ItemPage['next'] = null): ItemPage => ({ rows, next });
const locationPage = (rows: Location[]): LocationPage => ({ rows, next: null });
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createItemRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(createLocationRequestId).mockReturnValue('location-request');
  jest.mocked(listLocations).mockImplementation(async ({ parentId }) => {
    if (parentId === 'living') return locationPage([cabinet]);
    return locationPage([living, garage]);
  });
  jest.mocked(listItems).mockResolvedValue(itemPage([]));
});
afterEach(() => { jest.restoreAllMocks(); });

test('ITM-001 lists with paths and a total, searches, filters by category and location, sorts and loads more', async () => {
  const onOpen = jest.fn();
  const onAdd = jest.fn();
  jest.mocked(listItems).mockImplementation(async ({ filters, after }) => {
    if (after) return itemPage([summary('battery', '건전지', { location_id: 'cabinet', location_path: cabinetPlace.trail, quantity: 4 })]);
    if (filters.query || filters.category || filters.location) return itemPage([]);
    return itemPage([summary('remote', '리모컨', { category: 'APPLIANCE' })], { updatedAt: '2026-12-11T01:00:00+00:00', name: null, id: 'remote' });
  });
  await show(<ItemList householdId={household} mode={{ kind: 'browse', onOpen, onAdd, onLocations: jest.fn() }} />);
  expect(await screen.findByRole('button', { name: '리모컨, 거실 · 가전' })).toBeTruthy();
  expect(screen.getByText('물건 2개')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '더 보기' }));
  expect(await screen.findByRole('button', { name: '건전지, 거실 › 수납장 · 기타 · 4개' })).toBeTruthy();
  expect(listItems).toHaveBeenLastCalledWith({ householdId: household, filters: expect.objectContaining({ sort: 'UPDATED' }), after: { updatedAt: '2026-12-11T01:00:00+00:00', name: null, id: 'remote' } });
  await fireEvent.press(screen.getByRole('button', { name: '리모컨, 거실 · 가전' }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'remote' }));

  await fireEvent.changeText(screen.getByLabelText('물건 검색'), ' 여권 ');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByText('조건에 맞는 물건이 없어요.')).toBeTruthy();
  expect(screen.getByText("'여권' 검색 · 물건 0개")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '필터·정렬' }));
  await fireEvent.press(screen.getByRole('radio', { name: '서류·문구' }));
  await fireEvent.press(screen.getByRole('radio', { name: '이름순' }));
  await fireEvent.press(screen.getByRole('button', { name: '위치로 거르기' }));
  await fireEvent.press(await screen.findByRole('button', { name: '거실 안의 장소 보기' }));
  await fireEvent.press(await screen.findByRole('button', { name: '수납장, 가구 · 물건 1개' }));
  expect(await screen.findByText('위치: 거실 › 수납장 (하위 장소 포함)')).toBeTruthy();
  await waitFor(() => expect(listItems).toHaveBeenLastCalledWith({ householdId: household, filters: {
    query: '여권', category: 'DOCUMENT', location: cabinetPlace, includeChildren: true, sort: 'NAME',
  } }));
  // A new item starts in the filtered location.
  await fireEvent.press(screen.getByRole('button', { name: '물건 등록' }));
  expect(onAdd).toHaveBeenCalledWith(cabinetPlace);

  await fireEvent.press(screen.getByRole('button', { name: '검색·필터 초기화' }));
  expect(await screen.findByRole('button', { name: '리모컨, 거실 · 가전' })).toBeTruthy();
  expect(listItems).toHaveBeenLastCalledWith({ householdId: household, filters: {
    query: '', category: null, location: null, includeChildren: true, sort: 'NAME',
  } });
});

test('ITM-001 explains an empty household and returns a chosen item in select mode', async () => {
  const view = await show(<ItemList householdId={household} mode={{ kind: 'browse', onOpen: jest.fn(), onAdd: jest.fn(), onLocations: jest.fn() }} />);
  expect(await screen.findByText('아직 물건이 없어요. 이름과 보관 장소만 넣어 등록해 보세요.')).toBeTruthy();
  await view.unmount();

  const onSelect = jest.fn();
  jest.mocked(listItems).mockResolvedValue(itemPage([summary('filter', '필터')]));
  await show(<ItemList householdId={household} mode={{ kind: 'select', onSelect, onCancel: jest.fn() }} />);
  expect(screen.getByText('물건 선택')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '물건 등록' })).toBeNull();
  await fireEvent.press(await screen.findByRole('button', { name: '필터, 거실 · 기타' }));
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'filter' }));
});

test('ITM-001 leads to the consumables and, S23-G, to the shopping list, each only where the screen is given the way', async () => {
  const browse = { kind: 'browse' as const, onOpen: jest.fn(), onAdd: jest.fn(), onLocations: jest.fn() };
  const ways = () => ['소모품 교체 관리', '장보기 목록'].filter((name) => screen.queryByRole('button', { name }));
  const onConsumables = jest.fn();
  const onShopping = jest.fn();
  let view = await show(<ItemList householdId={household} mode={{ ...browse, onConsumables, onShopping }} />);
  await screen.findByText('아직 물건이 없어요. 이름과 보관 장소만 넣어 등록해 보세요.');
  expect(ways()).toEqual(['소모품 교체 관리', '장보기 목록']);
  // Side by side, the consumables first.
  const buttons = screen.getAllByRole('button');
  expect(buttons.indexOf(screen.getByRole('button', { name: '장보기 목록' })) - buttons.indexOf(screen.getByRole('button', { name: '소모품 교체 관리' }))).toBe(1);
  await fireEvent.press(screen.getByRole('button', { name: '장보기 목록' }));
  expect(onShopping).toHaveBeenCalledTimes(1);
  expect(onConsumables).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '소모품 교체 관리' }));
  expect(onConsumables).toHaveBeenCalledTimes(1);
  expect(onShopping).toHaveBeenCalledTimes(1);

  const cases: [ItemListMode, string[]][] = [
    [{ ...browse, onShopping }, ['장보기 목록']], [{ ...browse, onConsumables }, ['소모품 교체 관리']], [browse, []],
    // Picking an item for another screen leads nowhere else.
    [{ kind: 'select', onSelect: jest.fn(), onCancel: jest.fn() }, []],
  ];
  for (const [mode, expected] of cases) {
    await view.unmount();
    view = await show(<ItemList householdId={household} mode={mode} />);
    await screen.findByText(/^아직 (물건이 없어요|등록된 물건이 없어요)/);
    expect(ways()).toEqual(expected);
  }
});

test('TC-003/TC-004: saves with a name and a location only, then continues with the next item in the same place', async () => {
  const onOpen = jest.fn();
  jest.mocked(createItem)
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce({ household_id: household, item_id: 'passport', version: 1 })
    .mockResolvedValueOnce({ household_id: household, item_id: 'wallet', version: 1 });
  await show(<ItemForm householdId={household} initialPlace={null} onSaved={jest.fn()} onOpen={onOpen} onCancel={jest.fn()} />);

  await fireEvent.changeText(screen.getByLabelText('물건 이름'), ' 여권 ');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('보관 장소를 선택해 주세요.')).toBeTruthy();
  expect(createItem).not.toHaveBeenCalled();
  // Optional fields stay out of the way.
  expect(screen.queryByLabelText('브랜드 (선택)')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '보관 장소 선택' }));
  await fireEvent.press(await screen.findByRole('button', { name: '거실 안의 장소 보기' }));
  await fireEvent.press(await screen.findByRole('button', { name: '수납장, 가구 · 물건 1개' }));
  expect(await screen.findByText('보관 장소: 거실 › 수납장')).toBeTruthy();
  expect(screen.getByLabelText('물건 이름').props.value).toBe(' 여권 ');

  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  expect(listItems).toHaveBeenCalledWith({ householdId: household, filters: { query: '여권', category: null, location: cabinetPlace, includeChildren: false, sort: 'NAME' } });
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText("'여권'을(를) 거실 › 수납장에 저장했어요.")).toBeTruthy();
  const sent = {
    householdId: household, locationId: 'cabinet', name: ' 여권 ', category: 'OTHER', quantity: '1', description: '',
    brand: '', modelName: '', purchaseDate: '', tags: '',
  };
  expect(jest.mocked(createItem).mock.calls).toEqual([[sent, 'request-1'], [sent, 'request-1']]);

  await fireEvent.press(screen.getByRole('button', { name: '같은 장소에 다음 물건 등록' }));
  expect(screen.getByLabelText('물건 이름').props.value).toBe('');
  expect(screen.getByText('보관 장소: 거실 › 수납장')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('물건 이름'), '지갑');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('사진은 등록한 물건 화면에서 더할 수 있어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '등록한 물건 보기' }));
  expect(onOpen).toHaveBeenCalledWith('wallet');
  expect(createItem).toHaveBeenLastCalledWith({ ...sent, name: '지갑' }, 'request-2');
});

test('ITM002_BTN_AddConsumable follows a saved item; inside CNS-002 the new item is handed back instead', async () => {
  const onAddConsumable = jest.fn();
  const onCreated = jest.fn();
  jest.mocked(createItem)
    .mockResolvedValueOnce({ household_id: household, item_id: 'purifier', version: 1 })
    .mockResolvedValueOnce({ household_id: household, item_id: 'faucet', version: 1 });
  const first = await show(<ItemForm householdId={household} initialPlace={livingPlace} onSaved={jest.fn()} onAddConsumable={onAddConsumable} onCancel={jest.fn()} />);
  await fireEvent.changeText(screen.getByLabelText('물건 이름'), '공기청정기');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await fireEvent.press(await screen.findByRole('button', { name: '이 물건의 소모품 등록' }));
  expect(onAddConsumable).toHaveBeenCalledWith('purifier');
  await first.unmount();

  await show(<ItemForm householdId={household} initialPlace={livingPlace} onSaved={jest.fn()} onCreated={onCreated} onCancel={jest.fn()} />);
  await fireEvent.changeText(screen.getByLabelText('물건 이름'), ' 주방 수전 ');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith({ id: 'faucet', name: '주방 수전' }));
  expect(screen.queryByText(/저장했어요/)).toBeNull();
  expect(screen.queryByRole('button', { name: '이 물건의 소모품 등록' })).toBeNull();
});

test('ITM-002 warns about the same name in the same place, adds a new place inline and clears a deleted place', async () => {
  jest.mocked(listItems).mockResolvedValue(itemPage([summary('old-remote', ' 리모컨')]));
  jest.mocked(createItem)
    .mockRejectedValueOnce({ code: 'PT404', message: 'LOCATION_NOT_FOUND' })
    .mockResolvedValueOnce({ household_id: household, item_id: 'remote', version: 1 });
  jest.mocked(createLocation).mockResolvedValue({ household_id: household, location_id: 'shelf', version: 1 });
  jest.mocked(getLocation).mockResolvedValue(loc('shelf', '새 선반', [{ id: 'living', name: '거실' }], { kind: 'SHELF' }));
  await show(<ItemForm householdId={household} initialPlace={livingPlace} onSaved={jest.fn()} onOpen={jest.fn()} onCancel={jest.fn()} />);

  await fireEvent.changeText(screen.getByLabelText('물건 이름'), '리모컨');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('같은 이름의 물건이 이미 있어요')).toBeTruthy();
  expect(createItem).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '그래도 저장' }));
  expect(await screen.findByText('선택한 보관 장소가 삭제됐거나 접근할 수 없어요. 장소를 다시 선택해 주세요.')).toBeTruthy();
  expect(screen.getByText('보관 장소를 아직 고르지 않았어요.')).toBeTruthy();

  // ITM002_BTN_AddLocation: create a place where the picker is and use it.
  await fireEvent.press(screen.getByRole('button', { name: '보관 장소 선택' }));
  await fireEvent.press(await screen.findByRole('button', { name: '거실 안의 장소 보기' }));
  expect(screen.queryByRole('button', { name: '최상위에 두기' })).toBeNull();
  await fireEvent.press(await screen.findByRole('button', { name: '여기에 새 장소 추가' }));
  expect(await screen.findByText('상위 장소: 거실')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('장소 이름'), '새 선반');
  await fireEvent.press(screen.getByRole('radio', { name: '선반' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('보관 장소: 거실 › 새 선반')).toBeTruthy();
  expect(createLocation).toHaveBeenCalledWith(expect.objectContaining({ parentId: 'living', name: '새 선반', kind: 'SHELF' }), 'location-request');
  expect(getLocation).toHaveBeenCalledWith(household, 'shelf');
  expect(screen.getByLabelText('물건 이름').props.value).toBe('리모컨');
});

test('ITM-002 edit keeps details, sends the stored version and requires reloading after a conflict', async () => {
  const onReload = jest.fn();
  const onSaved = jest.fn();
  jest.mocked(updateItem)
    .mockRejectedValueOnce({ code: 'PT409', message: 'ITEM_CHANGED' });
  const stored = item({ quantity: 3, description: '소파 옆' });
  await show(<ItemForm householdId={household} item={stored} initialPlace={livingPlace} onSaved={onSaved} onCancel={jest.fn()} onReload={onReload} />);
  expect(screen.getByLabelText('브랜드 (선택)').props.value).toBe('맑음전자');
  expect(screen.getByLabelText('태그 (선택, 쉼표로 구분·10개까지)').props.value).toBe('거실');
  // S23-A: an optional day is picked and emptied without typing.
  const yesterday = addDays(householdToday(), -1);
  expect(screen.queryByRole('button', { name: '구매일 지우기' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '구매일: 어제' }));
  expect(screen.getByLabelText('구매일 (선택, 예: 2026-03-01)').props.value).toBe(yesterday);
  await fireEvent.press(screen.getByRole('button', { name: '구매일 지우기' }));
  expect(screen.getByLabelText('구매일 (선택, 예: 2026-03-01)').props.value).toBe('');
  await fireEvent.press(screen.getByRole('button', { name: '구매일: 어제' }));
  await fireEvent.changeText(screen.getByLabelText('수량'), '4');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('다른 가족이 먼저 이 물건을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  // The name and place did not change, so no duplicate check ran.
  expect(listItems).not.toHaveBeenCalled();
  expect(updateItem).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'remote', expectedVersion: 2, quantity: '4', locationId: 'living', purchaseDate: yesterday }), 'request-1');
  expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.press(screen.getByRole('button', { name: '최신 내용 다시 불러오기' }));
  expect(onReload).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();
});

test('ITM-003 re-reads the location before verifying it and refuses to confirm a place that changed', async () => {
  jest.mocked(getItem)
    .mockResolvedValueOnce(item())
    .mockResolvedValueOnce(item({ location_id: 'garage', location_path: garagePlace.trail, version: 3 }))
    .mockResolvedValueOnce(item({ location_id: 'garage', location_path: garagePlace.trail, version: 3 }))
    .mockResolvedValueOnce(item({ location_id: 'garage', location_path: garagePlace.trail, version: 3 }))
    .mockResolvedValue(item({ location_id: 'garage', location_path: garagePlace.trail, version: 3, last_verified_by: 'me-account' }));
  jest.mocked(verifyItemLocation).mockResolvedValue({ household_id: household, item_id: 'remote', version: 3, verified_at: '2026-12-11T02:00:00Z' });
  await show(<ItemDetail householdId={household} itemId="remote" onEdit={jest.fn()} onOpenLocation={jest.fn()} onClose={jest.fn()} />);
  expect(await screen.findByText('위치: 거실')).toBeTruthy();
  expect(screen.getByText(/· 구성원 other-ac$/)).toBeTruthy();
  expect(screen.getByText('브랜드: 맑음전자')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '이 위치에 있어요' }));
  expect(await screen.findByText('다른 가족이 위치를 바꿨어요. 지금 위치는 차고예요. 확인한 뒤 다시 눌러 주세요.')).toBeTruthy();
  expect(verifyItemLocation).not.toHaveBeenCalled();
  expect(await screen.findByText('위치: 차고')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '이 위치에 있어요' }));
  expect(await screen.findByText('차고에 있는 것을 확인했어요.')).toBeTruthy();
  expect(verifyItemLocation).toHaveBeenCalledWith({ householdId: household, itemId: 'remote', locationId: 'garage' }, 'request-1');
  expect(await screen.findByText(/· 나$/)).toBeTruthy();
});

test('ITM-003 moves with the current version, reports a conflict by re-reading, and deletes after confirmation', async () => {
  const onClose = jest.fn();
  jest.mocked(getItem).mockResolvedValueOnce(item()).mockResolvedValue(item({ version: 3 }));
  jest.mocked(moveItem)
    .mockRejectedValueOnce({ code: 'PT409', message: 'ITEM_CHANGED' })
    .mockResolvedValueOnce({ household_id: household, item_id: 'remote', version: 4 });
  jest.mocked(deleteItem).mockResolvedValue({ household_id: household, item_id: 'remote', version: 4, deleted: true });
  await show(<ItemDetail householdId={household} itemId="remote" onEdit={jest.fn()} onOpenLocation={jest.fn()} onClose={onClose} />);

  await fireEvent.press(await screen.findByRole('button', { name: '위치 이동' }));
  await fireEvent.press(await screen.findByRole('button', { name: '차고, 방' }));
  expect(await screen.findByText('다른 가족이 먼저 이 물건을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  await waitFor(() => expect(getItem).toHaveBeenCalledTimes(2));
  await fireEvent.press(screen.getByRole('button', { name: '위치 이동' }));
  await fireEvent.press(await screen.findByRole('button', { name: '차고, 방' }));
  expect(await screen.findByText("'리모컨'을(를) 차고(으)로 옮겼어요.")).toBeTruthy();
  expect(jest.mocked(moveItem).mock.calls).toEqual([
    [{ householdId: household, itemId: 'remote', expectedVersion: 2, locationId: 'garage' }, 'request-1'],
    [{ householdId: household, itemId: 'remote', expectedVersion: 3, locationId: 'garage' }, 'request-2'],
  ]);

  await fireEvent.press(screen.getByRole('button', { name: '물건 삭제' }));
  expect(screen.getByText("'리모컨'을(를) 삭제할까요? 삭제하면 물건 목록과 검색에서 사라져요.")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(deleteItem).toHaveBeenCalledWith({ householdId: household, itemId: 'remote', expectedVersion: 3 }, 'request-3');
});

test('ITM-003 leaves an item that was deleted elsewhere', async () => {
  const onClose = jest.fn();
  jest.mocked(getItem).mockRejectedValue({ code: 'PT404', message: 'NOT_FOUND' });
  await show(<ItemDetail householdId={household} itemId="gone" onEdit={jest.fn()} onOpenLocation={jest.fn()} onClose={onClose} />);
  expect(await screen.findByText('물건을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '물건 목록으로' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});
