import { AppState } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  createLocation, createLocationRequestId, getLocation, listLocations, type Location, type LocationPage,
} from '@/features/locations/locations';
import { BoxBatchForm } from '../BoxBatchForm';
import { createItemRequestId, createItemsInBox, type ItemPlace } from '../items';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('../items', () => ({
  ...jest.requireActual('../items'),
  createItemsInBox: jest.fn(), createItemRequestId: jest.fn(),
}));
jest.mock('@/features/locations/locations', () => ({
  ...jest.requireActual('@/features/locations/locations'),
  listLocations: jest.fn(), getLocation: jest.fn(), createLocation: jest.fn(), createLocationRequestId: jest.fn(),
}));

const household = 'home';
function loc(id: string, name: string, kind: Location['kind'], path: Location['path'] = [], extra: Partial<Location> = {}): Location {
  return { id, parent_id: path.at(-1)?.id ?? null, name, kind, description: null, version: 1, child_count: 0, item_count: 0, total_item_count: 0, path, ...extra };
}
const storage = loc('storage', '창고', 'ROOM', [], { child_count: 1 });
const winterBox = loc('winter', '겨울옷 상자', 'BOX', [{ id: 'storage', name: '창고' }]);
const toolBox = loc('tools', '공구 상자', 'BOX');
const winterPlace: ItemPlace = { id: 'winter', trail: [{ id: 'storage', name: '창고' }, { id: 'winter', name: '겨울옷 상자' }] };
const page = (rows: Location[]): LocationPage => ({ rows, next: null });
const lines = (n: number, prefix = '물건') => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`);
const show = async (props: Partial<Parameters<typeof BoxBatchForm>[0]> = {}) => {
  const handlers = { onSaved: jest.fn(), onCancel: jest.fn() };
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <BoxBatchForm householdId={household} initialBox={null} {...handlers} {...props} />
  </SafeAreaProvider>);
  return handlers;
};
const typeNames = (text: string) => fireEvent.changeText(screen.getByLabelText('이름 목록 (한 줄에 하나, 최대 50개)'), text);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createItemRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(createLocationRequestId).mockReturnValue('location-request');
  jest.mocked(listLocations).mockImplementation(async ({ parentId }) => page(parentId === 'storage' ? [winterBox] : [storage, toolBox]));
  jest.mocked(createItemsInBox).mockImplementation(async (input) => ({
    household_id: household, location_id: input.locationId, count: input.names.length, item_ids: input.names.map((_, i) => `item-${i}`),
  }));
});
afterEach(() => { jest.restoreAllMocks(); });

test('TC-006: ten lines become a preview, rows can be fixed or dropped, and all are saved into the box at once', async () => {
  const { onSaved } = await show({ initialBox: winterPlace });
  expect(screen.getByText('상자: 창고 › 겨울옷 상자')).toBeTruthy();
  await typeNames(`  ${lines(10, '스웨터').join('\n\n')}  \n\n`);
  await fireEvent.press(screen.getByRole('button', { name: '목록 분석' }));
  expect(screen.getByRole('header', { name: '미리보기 10개' })).toBeTruthy();
  expect(screen.getByLabelText('1번째 물건').props.value).toBe('스웨터 1');

  await fireEvent.changeText(screen.getByLabelText('2번째 물건'), '목도리');
  await fireEvent.press(screen.getByRole('button', { name: '10번째 물건 빼기' }));
  await fireEvent.press(screen.getByRole('button', { name: '9번째 물건 빼기' }));
  expect(screen.getByRole('header', { name: '미리보기 8개' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '의류·잡화' }));
  await fireEvent.press(screen.getByRole('button', { name: '8개 한꺼번에 저장' }));
  expect(onSaved).toHaveBeenCalledWith('winter', 8);
  expect(createItemsInBox).toHaveBeenCalledWith({
    householdId: household, locationId: 'winter', category: 'CLOTHING',
    names: ['스웨터 1', '목도리', '스웨터 3', '스웨터 4', '스웨터 5', '스웨터 6', '스웨터 7', '스웨터 8'],
  }, 'request-1');
});

test('ITM-004 exceptions: no box, an empty list, 51 names and a bad row are refused before saving', async () => {
  await show();
  await fireEvent.press(screen.getByRole('button', { name: '목록 분석' }));
  expect(screen.getByText('등록할 물건 이름을 한 줄에 하나씩 입력해 주세요.')).toBeTruthy();
  await typeNames('\n \n');
  await fireEvent.press(screen.getByRole('button', { name: '목록 분석' }));
  expect(screen.getByText('등록할 물건 이름을 한 줄에 하나씩 입력해 주세요.')).toBeTruthy();
  expect(screen.queryByText(/미리보기/)).toBeNull();

  await typeNames(lines(51).join('\n'));
  await fireEvent.press(screen.getByRole('button', { name: '목록 분석' }));
  expect(screen.getByText('한 번에 50개까지 등록할 수 있어요. 지금 51개예요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '51개 한꺼번에 저장' }));
  expect(screen.getByText('물건을 담을 상자를 선택해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '51번째 물건 빼기' }));
  await fireEvent.changeText(screen.getByLabelText('3번째 물건'), '   ');
  await fireEvent.press(screen.getByRole('button', { name: '50개 한꺼번에 저장' }));
  expect(screen.getByText('물건 이름은 1~100자로 입력해 주세요.')).toBeTruthy();
  expect(screen.queryByText(/50개까지/)).toBeNull();
  expect(createItemsInBox).not.toHaveBeenCalled();
});

test('a box is chosen among boxes only, or created as a box, without losing the list', async () => {
  const { onSaved } = await show();
  await typeNames('망치\n드라이버\n망치');
  await fireEvent.press(screen.getByRole('button', { name: '목록 분석' }));
  expect(screen.getByText('같은 이름이 여러 번 있어요: 망치. 그대로 저장하면 각각 등록돼요.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '상자 선택' }));
  expect(await screen.findByRole('header', { name: '상자 선택' })).toBeTruthy();
  const room = await screen.findByRole('button', { name: '창고, 방 · 하위 1곳 · 상자만 고를 수 있어요' });
  expect(room.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
  await fireEvent.press(screen.getByRole('button', { name: '창고 안의 장소 보기' }));
  await fireEvent.press(await screen.findByRole('button', { name: '겨울옷 상자, 상자' }));
  expect(await screen.findByText('상자: 창고 › 겨울옷 상자')).toBeTruthy();
  expect(screen.getByRole('header', { name: '미리보기 3개' })).toBeTruthy();

  jest.mocked(createLocation).mockResolvedValue({ household_id: household, location_id: 'new-box', version: 1 });
  jest.mocked(getLocation).mockResolvedValue(loc('new-box', '책 상자', 'BOX'));
  await fireEvent.press(screen.getByRole('button', { name: '새 상자 만들기' }));
  expect(screen.getByRole('radio', { name: '상자' }).props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
  await fireEvent.changeText(screen.getByLabelText('장소 이름'), '책 상자');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('상자: 책 상자')).toBeTruthy();
  expect(createLocation).toHaveBeenCalledWith(expect.objectContaining({ parentId: null, name: '책 상자', kind: 'BOX' }), 'location-request');
  await fireEvent.press(screen.getByRole('button', { name: '3개 한꺼번에 저장' }));
  expect(onSaved).toHaveBeenCalledWith('new-box', 3);
});

test('a failed save keeps the list; a retry reuses the request; a box that is gone or no box must be chosen again', async () => {
  const { onSaved } = await show({ initialBox: winterPlace });
  await typeNames(lines(10).join('\n'));
  await fireEvent.press(screen.getByRole('button', { name: '목록 분석' }));
  jest.mocked(createItemsInBox).mockRejectedValueOnce(new TypeError('Network request failed'));
  await fireEvent.press(screen.getByRole('button', { name: '10개 한꺼번에 저장' }));
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.getByRole('header', { name: '미리보기 10개' })).toBeTruthy();
  jest.mocked(createItemsInBox).mockRejectedValueOnce({ code: 'PT404', message: 'LOCATION_NOT_FOUND' });
  await fireEvent.press(screen.getByRole('button', { name: '10개 한꺼번에 저장' }));
  expect(await screen.findByText('선택한 보관 장소가 삭제됐거나 접근할 수 없어요. 장소를 다시 선택해 주세요.')).toBeTruthy();
  expect(screen.getByText('물건을 담을 상자를 아직 고르지 않았어요.')).toBeTruthy();
  expect(jest.mocked(createItemsInBox).mock.calls.map(([, request]) => request)).toEqual(['request-1', 'request-1']);

  await fireEvent.press(screen.getByRole('button', { name: '상자 선택' }));
  await fireEvent.press(await screen.findByRole('button', { name: '공구 상자, 상자' }));
  jest.mocked(createItemsInBox).mockRejectedValueOnce({ code: '22023', message: 'BOX_REQUIRED' });
  await fireEvent.press(await screen.findByRole('button', { name: '10개 한꺼번에 저장' }));
  expect(await screen.findByText('상자 유형의 장소에만 한꺼번에 등록할 수 있어요. 상자를 다시 골라 주세요.')).toBeTruthy();
  expect(screen.getByText('물건을 담을 상자를 아직 고르지 않았어요.')).toBeTruthy();
  expect(onSaved).not.toHaveBeenCalled();
  expect(jest.mocked(createItemsInBox).mock.calls.at(-1)?.[1]).toBe('request-2');
});

test('cancelling asks before discarding a typed list', async () => {
  const { onCancel } = await show({ initialBox: winterPlace });
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  await typeNames('양말');
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(screen.getByRole('header', { name: '작성 중인 목록을 버릴까요?' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '계속 작성' }));
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  await fireEvent.press(screen.getByRole('button', { name: '버리고 나가기' }));
  expect(onCancel).toHaveBeenCalledTimes(2);
});
