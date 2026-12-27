import type { ReactElement } from 'react';
import { AppState, Linking } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listHouseholdMembers, type HouseholdMember } from '@/features/household/household';
import { getStickerBook, parseStickerBook } from '@/features/stickers/stickers';
import { listItems, type ItemSummary } from '@/features/items/items';
import { addDays, addMonths, dayInWords, formatDay, householdToday, monthStart } from '@/shared/dates';
import { ConsumableDetail } from '../ConsumableDetail';
import { ConsumableForm } from '../ConsumableForm';
import { ConsumableList } from '../ConsumableList';
import {
  createConsumable, createConsumableRequestId, deleteConsumable, getConsumable, listConsumableReplacements, listConsumables,
  replaceConsumable, updateConsumable, type Consumable, type ConsumableReplacement, type ConsumableSummary,
} from '../consumables';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../consumables', () => ({
  ...jest.requireActual('../consumables'),
  listConsumables: jest.fn(), getConsumable: jest.fn(), listConsumableReplacements: jest.fn(), createConsumable: jest.fn(),
  updateConsumable: jest.fn(), replaceConsumable: jest.fn(), deleteConsumable: jest.fn(), createConsumableRequestId: jest.fn(),
}));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholdMembers: jest.fn() }));
jest.mock('@/features/stickers/stickers', () => ({ ...jest.requireActual('@/features/stickers/stickers'), getStickerBook: jest.fn() }));
jest.mock('@/features/items/items', () => ({ ...jest.requireActual('@/features/items/items'), listItems: jest.fn() }));

const today = householdToday();
const member = (user_id: string, role: HouseholdMember['role'], joined_at: string): HouseholdMember => ({ household_id: 'home', user_id, role, joined_at });
const members = [member('other-account-id', 'ADMIN', '2026-01-01T00:00:00Z'), member('me-account', 'MEMBER', '2026-02-01T00:00:00Z')];
const row = (id: string, name: string, extra: Partial<ConsumableSummary> = {}): ConsumableSummary => ({
  consumable_id: id, item_id: 'purifier', item_name: '공기청정기', name, last_replaced_on: addDays(today, -60), next_replace_on: addDays(today, 30),
  cycle_value: 3, cycle_unit: 'MONTH', status: 'NORMAL', days_left: 30, assignee_id: null, reminder_to: 'me-account', round: 1, version: 1,
  updated_at: '2026-12-11T00:00:00Z', total_count: 3, due_count: 2, ...extra,
});
const stored = (extra: Partial<Consumable> = {}): Consumable => ({
  consumable_id: 'filter', item_id: 'purifier', item_name: '공기청정기', location_id: 'shelf',
  location_path: [{ id: 'living', name: '거실' }, { id: 'shelf', name: '선반' }], name: '공기청정기 필터',
  last_replaced_on: addDays(today, -40), next_replace_on: addDays(today, -2), cycle_value: 1, cycle_unit: 'MONTH', status: 'OVERDUE',
  days_left: -2, assignee_id: 'other-account-id', reminder_to: 'other-account-id', reminders: [0, 3], model_number: 'HF-200', purchase_url: 'http://shop.example/filter',
  description: '거실 창가 쪽', round: 2, created_by: 'me-account', created_at: '2026-12-11T00:00:00Z', updated_at: '2026-12-11T00:00:00Z',
  version: 3, ...extra,
});
const history = (extra: Partial<ConsumableReplacement> = {}): ConsumableReplacement => ({
  replacement_id: 'r1', round: 1, replaced_on: addDays(today, -40), scheduled_on: addDays(today, -38), next_replace_on: addDays(today, -2),
  cycle_value: 1, cycle_unit: 'MONTH', replaced_by: 'me-account', created_at: '2026-12-11T00:30:00Z', ...extra,
});
const summary = (id: string, name: string): ItemSummary => ({
  id, location_id: 'living', name, category: 'APPLIANCE', quantity: 1, tags: [], version: 1, updated_at: '2026-12-11T01:00:00Z',
  location_path: [{ id: 'living', name: '거실' }], total_count: 1,
});
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);
const save = () => fireEvent.press(screen.getByRole('button', { name: '저장' }));

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createConsumableRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(listHouseholdMembers).mockResolvedValue(members);
  jest.mocked(listConsumableReplacements).mockResolvedValue([]);
});
afterEach(() => { jest.restoreAllMocks(); });

test('CNS-001 shows the due count and rows by next date, filters by status, searches, and replaces a due row today', async () => {
  const onOpen = jest.fn();
  const onAdd = jest.fn();
  const late = row('late', '정수 필터', { item_name: '정수기', next_replace_on: addDays(today, -2), status: 'OVERDUE', days_left: -2, round: 2 });
  const soon = row('soon', '칫솔모', { item_name: '전동칫솔', next_replace_on: today, status: 'DUE_SOON', days_left: 0, assignee_id: 'other-account-id', reminder_to: 'other-account-id', cycle_unit: 'WEEK', cycle_value: 2 });
  const later = row('later', '가습기 필터', { reminder_to: null });
  jest.mocked(listConsumables).mockImplementation(async ({ filters }) => {
    if (filters.status === 'DUE_SOON') return { rows: [{ ...soon, total_count: 1 }], next: null };
    if (filters.status === 'NORMAL' || filters.query === '없음') return { rows: [], next: null };
    if (filters.query) return { rows: [{ ...late, total_count: 1 }], next: null };
    return { rows: [late, soon, later], next: null };
  });
  jest.mocked(replaceConsumable).mockResolvedValue({ household_id: 'home', consumable_id: 'late', version: 2, next_replace_on: addMonths(today, 3), round: 3 } as never);
  await show(<ConsumableList householdId="home" onOpen={onOpen} onAdd={onAdd} />);

  expect(await screen.findByText('교체 임박·지남 2개')).toBeTruthy();
  expect(screen.getByText('소모품 3개')).toBeTruthy();
  expect(screen.getByRole('button', { name: `정수 필터, 정수기 · 다음 교체 ${formatDay(addDays(today, -2), today)} · D+2 · 교체 지남 · 3개월마다` })).toBeTruthy();
  expect(screen.getByRole('button', { name: '칫솔모, 전동칫솔 · 다음 교체 오늘 · D-day · 교체 임박 · 담당 구성원 other-ac · 2주마다' })).toBeTruthy();
  expect(screen.getByRole('button', { name: `가습기 필터, 공기청정기 · 다음 교체 ${formatDay(addDays(today, 30), today)} · D-30 · 여유 있음 · 담당 재지정 필요 · 3개월마다` })).toBeTruthy();
  expect(screen.getByRole('button', { name: '정수 필터 오늘 교체 완료' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '칫솔모 오늘 교체 완료' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '가습기 필터 오늘 교체 완료' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /^가습기 필터, / }));
  expect(onOpen).toHaveBeenCalledWith(later);
  await fireEvent.press(screen.getByRole('button', { name: '소모품 추가' }));
  expect(onAdd).toHaveBeenCalledTimes(1);

  // CNS001_BTN_Complete: today, for the round this row shows.
  // S21-C: the family hearts follow once the book is read (synthetic values).
  jest.mocked(getStickerBook).mockResolvedValue(parseStickerBook({ hearts: 9, today: 5, daily_limit: 10, stickers: [] }));
  await fireEvent.press(screen.getByRole('button', { name: '정수 필터 오늘 교체 완료' }));
  expect(await screen.findByText(`'정수 필터'을(를) 오늘 교체했어요. 다음 교체일은 ${formatDay(addMonths(today, 3), today)}이에요. 가족 하트 +2 (오늘 5/10).`)).toBeTruthy();
  expect(replaceConsumable).toHaveBeenCalledWith({ householdId: 'home', consumableId: 'late', expectedRound: 2, replacedOn: today }, 'request-1');
  await waitFor(() => expect(listConsumables).toHaveBeenCalledTimes(2));

  await fireEvent.press(screen.getByRole('radio', { name: '교체 임박' }));
  expect(await screen.findByText('교체 임박 · 소모품 1개')).toBeTruthy();
  expect(screen.queryByText(/오늘 교체했어요/)).toBeNull();
  expect(listConsumables).toHaveBeenLastCalledWith(expect.objectContaining({ householdId: 'home', filters: { status: 'DUE_SOON', query: '' }, itemId: null, after: null }));
  await fireEvent.press(screen.getByRole('radio', { name: '여유 있음' }));
  expect(await screen.findByText('여유 있는 소모품이 없어요.')).toBeTruthy();
  expect(screen.queryByText('지금 바꿀 소모품이 없어요.')).toBeNull();
  expect(screen.queryByText(/교체 임박·지남/)).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '검색·필터 초기화' }));
  await fireEvent.changeText(screen.getByLabelText('소모품 검색 (이름·물건·규격)'), ' 정수 ');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByText("'정수' 검색 · 소모품 1개")).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('소모품 검색 (이름·물건·규격)'), '없음');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByText('조건에 맞는 소모품이 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '검색·필터 초기화' }));
  expect(await screen.findByText('소모품 3개')).toBeTruthy();
  expect(screen.getByLabelText('소모품 검색 (이름·물건·규격)').props.value).toBe('');
});

test('CNS-001 tells a round someone else closed and re-reads; an empty household is invited to add one', async () => {
  jest.mocked(listConsumables).mockResolvedValueOnce({ rows: [row('late', '정수 필터', { status: 'OVERDUE', days_left: -1 })], next: null })
    .mockResolvedValue({ rows: [], next: null });
  jest.mocked(replaceConsumable).mockRejectedValue({ code: 'PT409', message: 'ALREADY_REPLACED' });
  await show(<ConsumableList householdId="home" onOpen={jest.fn()} onAdd={jest.fn()} />);
  await fireEvent.press(await screen.findByRole('button', { name: '정수 필터 오늘 교체 완료' }));
  expect(await screen.findByText('다른 가족이 이미 이번 교체를 완료했어요. 최신 일정을 확인해 주세요.')).toBeTruthy();
  expect(await screen.findByText('아직 소모품이 없어요. 필터·칫솔처럼 바꿔 줄 것을 추가해 보세요.')).toBeTruthy();
  expect(screen.getByText('지금 바꿀 소모품이 없어요.')).toBeTruthy();
});

test('CNS-003 shows the schedule, place, product details and history, opens the link and records an actual date', async () => {
  const onEdit = jest.fn();
  const onOpenItem = jest.fn();
  const onAddTask = jest.fn();
  const yesterday = addDays(today, -1);
  jest.mocked(getConsumable).mockResolvedValueOnce(stored())
    .mockResolvedValue(stored({ round: 3, version: 4, last_replaced_on: yesterday, next_replace_on: addMonths(yesterday, 1), status: 'NORMAL', days_left: 27 }));
  jest.mocked(listConsumableReplacements).mockResolvedValue([history()]);
  jest.mocked(replaceConsumable).mockResolvedValue({ household_id: 'home', consumable_id: 'filter', version: 4, next_replace_on: addMonths(yesterday, 1), round: 3 } as never);
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('no handler'));
  await show(<ConsumableDetail householdId="home" consumableId="filter" onEdit={onEdit} onOpenItem={onOpenItem} onAddTask={onAddTask} onClose={jest.fn()} />);

  expect(await screen.findByRole('header', { name: '공기청정기 필터' })).toBeTruthy();
  expect(screen.getByText(`다음 교체: ${formatDay(addDays(today, -2), today)} · D+2 · 교체 지남`)).toBeTruthy();
  expect(screen.getByText(`최근 교체: ${formatDay(addDays(today, -40), today)}`)).toBeTruthy();
  expect(screen.getByText('교체 주기: 1개월마다')).toBeTruthy();
  expect(screen.getByText('보관 위치: 거실 › 선반')).toBeTruthy();
  expect(screen.getByText('담당: 구성원 other-ac')).toBeTruthy();
  expect(screen.getByText('알림 받는 사람: 구성원 other-ac')).toBeTruthy();
  expect(screen.getByText('알림: 3일 전, 당일 오전 9시')).toBeTruthy();
  expect(screen.getByText('규격: HF-200')).toBeTruthy();
  expect(screen.getByText('거실 창가 쪽')).toBeTruthy();
  expect(screen.getByText('보안 연결(https)이 아닌 주소예요. 열기 전에 주소를 확인해 주세요.')).toBeTruthy();
  expect(await screen.findByText(`${formatDay(addDays(today, -40), today)} 교체 (예정 ${formatDay(addDays(today, -38), today)}) · 나 · 기록 12월 11일 09:30`)).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '구매 링크 열기' }));
  expect(openURL).toHaveBeenCalledWith('http://shop.example/filter');
  await fireEvent.press(screen.getByRole('button', { name: '구매 링크 열기' }));
  expect(await screen.findByText('구매 링크를 열지 못했어요. 설정 변경에서 주소를 확인해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '관련 물건: 공기청정기' }));
  expect(onOpenItem).toHaveBeenCalledWith('purifier');
  await fireEvent.press(screen.getByRole('button', { name: '설정 변경' }));
  expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ consumable_id: 'filter', version: 3 }));
  await fireEvent.press(screen.getByRole('button', { name: '교체 할 일 만들기' }));
  expect(onAddTask).toHaveBeenCalledWith(expect.objectContaining({ item_id: 'purifier' }));
  // S22-G-B: as on the deadline detail, finishing a task is not a replacement.
  expect(screen.getByText('할 일을 완료해도 교체는 따로 기록해요.')).toBeTruthy();

  // CNS003_BTN_Replace: today by default; a future day or one before the last replacement is refused here.
  const day = screen.getByLabelText('실제 교체일 (예: 2026-12-01)');
  expect(day.props.value).toBe(today);
  expect(screen.getByText(`기록하면 다음 교체일은 ${formatDay(addMonths(today, 1), today)}이 돼요.`)).toBeTruthy();
  await fireEvent.changeText(day, addDays(today, 1));
  expect(screen.queryByText(/기록하면 다음 교체일은/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '교체 완료' }));
  expect(await screen.findByText('교체일은 오늘이나 지난 날짜로 입력해 주세요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('실제 교체일 (예: 2026-12-01)'), addDays(today, -41));
  await fireEvent.press(screen.getByRole('button', { name: '교체 완료' }));
  expect(await screen.findByText('실제 교체일은 최근 교체일보다 앞설 수 없어요. 날짜를 다시 확인해 주세요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('실제 교체일 (예: 2026-12-01)'), '2026-13-01');
  await fireEvent.press(screen.getByRole('button', { name: '교체 완료' }));
  expect(await screen.findByText('실제 교체일을 2026-12-01 형식으로 입력해 주세요.')).toBeTruthy();
  expect(replaceConsumable).not.toHaveBeenCalled();

  // S23-A: the day is picked, not typed; the calendar offers no day after today or before the last replacement.
  const offered = (day: string) => !screen.getByRole('button', { name: dayInWords(day, today) }).props.accessibilityState.disabled;
  await fireEvent.press(screen.getByRole('button', { name: '실제 교체일 달력 열기' }));
  await fireEvent.press(screen.getByRole('button', { name: '실제 교체일 달력: 다음 달' }));
  expect(offered(addMonths(monthStart(today), 1))).toBe(false);
  await fireEvent.press(screen.getByRole('button', { name: '실제 교체일 달력: 이전 해' }));
  expect(offered(addMonths(monthStart(today), -11))).toBe(false);
  await fireEvent.press(screen.getByRole('button', { name: '실제 교체일 달력 닫기' }));
  await fireEvent.press(screen.getByRole('button', { name: '실제 교체일: 어제' }));
  expect(screen.getByLabelText('실제 교체일 (예: 2026-12-01)').props.value).toBe(yesterday);
  expect(screen.getByText(`기록하면 다음 교체일은 ${formatDay(addMonths(yesterday, 1), today)}이 돼요.`)).toBeTruthy();
  // S21-C: these two hearts crossed the sofa's mark a moment ago (synthetic values).
  jest.mocked(getStickerBook).mockResolvedValue(parseStickerBook({ hearts: 21, today: 6, daily_limit: 10, stickers: [
    { id: 'lamp', hearts_needed: 10, unlocked: true, unlocked_at: '2026-12-01T00:00:00Z' },
    { id: 'sofa', hearts_needed: 20, unlocked: true, unlocked_at: new Date().toISOString() },
  ] }));
  await fireEvent.press(screen.getByRole('button', { name: '교체 완료' }));
  expect(await screen.findByText(`교체를 기록했어요. 다음 교체일은 ${formatDay(addMonths(yesterday, 1), today)}이에요. 가족 하트 +2 (오늘 6/10). 새 스티커 '소파'가 열렸어요!`)).toBeTruthy();
  expect(replaceConsumable).toHaveBeenCalledWith({ householdId: 'home', consumableId: 'filter', expectedRound: 2, replacedOn: yesterday }, 'request-1');
  expect(await screen.findByText(`최근 교체: ${formatDay(yesterday, today)}`)).toBeTruthy();
  expect(screen.getByLabelText('실제 교체일 (예: 2026-12-01)').props.value).toBe(today);
  expect(listConsumableReplacements).toHaveBeenCalledTimes(2);
});

test('S22-K CNS-003 searches Coupang by name and size, lowest price first, with no saved link, and says when it cannot open', async () => {
  jest.mocked(getConsumable).mockResolvedValue(stored({ purchase_url: null }));
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('no handler'));
  await show(<ConsumableDetail householdId="home" consumableId="filter" onEdit={jest.fn()} onOpenItem={jest.fn()} onAddTask={jest.fn()} onClose={jest.fn()} />);

  expect(await screen.findByRole('header', { name: '공기청정기 필터' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '구매 링크 열기' })).toBeNull();
  const search = screen.getByRole('button', { name: '쿠팡에서 최저가 검색: 공기청정기 필터 HF-200' });
  expect(screen.getByText('쿠팡에서 최저가 검색')).toBeTruthy();
  await fireEvent.press(search);
  expect(openURL).toHaveBeenCalledWith(`https://www.coupang.com/np/search?q=${encodeURIComponent('공기청정기 필터 HF-200')}&sorter=salePriceAsc`);
  expect(screen.queryByRole('alert')).toBeNull();
  await fireEvent.press(search);
  expect(await screen.findByText('쿠팡을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(openURL).toHaveBeenCalledTimes(2);
});

test('CNS-003 re-reads after a round closed elsewhere, deletes after confirmation, and leaves one that is gone', async () => {
  const onClose = jest.fn();
  const quiet = { purchase_url: 'https://shop.example/filter', model_number: null, description: null, assignee_id: null, reminder_to: 'me-account', reminders: [] };
  // The creator leaves meanwhile: nobody is reminded until someone is assigned (P-04).
  jest.mocked(getConsumable).mockResolvedValueOnce(stored(quiet)).mockResolvedValueOnce(stored({ ...quiet, reminder_to: null, round: 3, version: 4 }))
    .mockResolvedValue(stored({ ...quiet, reminder_to: null, round: 3, version: 5 }));
  jest.mocked(replaceConsumable).mockRejectedValue({ code: 'PT409', message: 'ALREADY_REPLACED' });
  jest.mocked(deleteConsumable).mockRejectedValueOnce({ code: 'PT409', message: 'CONSUMABLE_CHANGED' })
    .mockResolvedValue({ household_id: 'home', consumable_id: 'filter', version: 5, deleted: true, reminders_cancelled: 2 } as never);
  const view = await show(<ConsumableDetail householdId="home" consumableId="filter" onEdit={jest.fn()} onOpenItem={jest.fn()} onAddTask={jest.fn()} onClose={onClose} />);
  expect(await screen.findByText('담당: 지정 안 함')).toBeTruthy();
  expect(screen.getByText('알림 받는 사람: 나 (등록한 사람)')).toBeTruthy();
  expect(screen.queryByText(/알림을 보낼 사람이 없어요/)).toBeNull();
  expect(screen.getByText('알림: 없음')).toBeTruthy();
  expect(screen.getByRole('button', { name: '구매 링크 열기' })).toBeTruthy();
  // S22-K: the search stays beside a saved link; with no size it looks for the name alone.
  expect(screen.getByRole('button', { name: '쿠팡에서 최저가 검색: 공기청정기 필터' })).toBeTruthy();
  expect(screen.queryByText('보안 연결(https)이 아닌 주소예요. 열기 전에 주소를 확인해 주세요.')).toBeNull();
  expect(await screen.findByText('아직 교체 기록이 없어요.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '교체 완료' }));
  expect(await screen.findByText('다른 가족이 이미 이번 교체를 완료했어요. 최신 일정을 확인해 주세요.')).toBeTruthy();
  await waitFor(() => expect(getConsumable).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('알림 받는 사람: 없음 · 담당 재지정 필요')).toBeTruthy();
  expect(screen.getByText('담당자도 등록한 사람도 가족 공간에 없어 알림을 보낼 사람이 없어요. 설정 변경에서 담당자를 정해 주세요.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '소모품 관리 삭제' }));
  expect(screen.getByText("'공기청정기 필터' 관리를 삭제할까요? 목록과 알림에서 사라지고, 교체 이력은 기록으로 남아요.")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  expect(await screen.findByText('다른 가족이 먼저 이 소모품을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  await waitFor(() => expect(getConsumable).toHaveBeenCalledTimes(3));
  await fireEvent.press(await screen.findByRole('button', { name: '소모품 관리 삭제' }));
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(jest.mocked(deleteConsumable).mock.calls.map(([input]) => input.expectedVersion)).toEqual([4, 5]);
  await view.unmount();

  jest.mocked(getConsumable).mockReset().mockRejectedValue({ code: 'PT404', message: 'NOT_FOUND' });
  await show(<ConsumableDetail householdId="home" consumableId="gone" onEdit={jest.fn()} onOpenItem={jest.fn()} onAddTask={jest.fn()} onClose={onClose} />);
  expect(await screen.findByText('소모품을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '소모품 목록으로' }));
  expect(onClose).toHaveBeenCalledTimes(2);
});

test('TC-008 on CNS-002: the next date follows the last day and cycle until set by hand, and inputs are checked before saving', async () => {
  const onSaved = jest.fn();
  jest.mocked(createConsumable).mockRejectedValueOnce({ code: 'PT404', message: 'ITEM_NOT_FOUND' })
    .mockResolvedValue({ household_id: 'home', consumable_id: 'c-1', version: 1, next_replace_on: today, round: 1, reminders_scheduled: 2 } as never);
  jest.mocked(listItems).mockResolvedValue({ rows: [summary('faucet', '주방 수전')], next: null });
  await show(<ConsumableForm householdId="home" initialItem={{ id: 'purifier', name: '공기청정기' }} onSaved={onSaved} onCancel={jest.fn()} />);

  expect(screen.getByText('관련 물건: 공기청정기')).toBeTruthy();
  expect(screen.getByLabelText('최근 교체일 (예: 2026-12-01)').props.value).toBe(today);
  expect(screen.getByLabelText('교체 주기 (1~999)').props.value).toBe('3');
  expect(screen.getByRole('radio', { name: '개월', checked: true })).toBeTruthy();
  expect(screen.getByRole('radio', { name: '자동 계산', checked: true })).toBeTruthy();
  expect(screen.getByText(`다음 교체일: ${formatDay(addMonths(today, 3), today)} (최근 교체일 + 주기)`)).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: '당일', checked: true })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: '3일 전', checked: true })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: '7일 전', checked: false })).toBeTruthy();
  expect(screen.getByText('고른 날 오전 9시에 알려요.')).toBeTruthy();
  expect(await screen.findByRole('radio', { name: '지정 안 함', checked: true })).toBeTruthy();
  expect(screen.getByText('담당자를 정하지 않으면 등록한 사람에게 알려요.')).toBeTruthy();

  await save();
  expect(screen.getByText('소모품 이름은 1~100자로 입력해 주세요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('소모품 이름 (예: 정수기 필터)'), ' 정수 필터 ');
  await fireEvent.changeText(screen.getByLabelText('교체 주기 (1~999)'), '0');
  await fireEvent.changeText(screen.getByLabelText('최근 교체일 (예: 2026-12-01)'), addDays(today, 1));
  expect(screen.getByText('최근 교체일과 주기를 입력하면 다음 교체일을 계산해요.')).toBeTruthy();
  await save();
  expect(screen.getByText('교체 주기는 1~999 사이의 숫자로 입력해 주세요.')).toBeTruthy();
  expect(screen.getByText('최근 교체일은 오늘이나 지난 날짜로 입력해 주세요.')).toBeTruthy();
  const last = addDays(today, -3);
  // S23-A: a past day is one press; a day after today is not offered.
  await fireEvent.press(screen.getByRole('button', { name: '최근 교체일 달력 열기' }));
  await fireEvent.press(screen.getByRole('button', { name: '최근 교체일 달력: 다음 달' }));
  // The calendar opened on the month of the day typed above (tomorrow).
  expect(screen.getByRole('button', { name: dayInWords(addMonths(monthStart(addDays(today, 1)), 1), today) }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: '최근 교체일: 일주일 전' }));
  expect(screen.queryByLabelText('최근 교체일 달력')).toBeNull();
  expect(screen.getByLabelText('최근 교체일 (예: 2026-12-01)').props.value).toBe(addDays(today, -7));
  await fireEvent.changeText(screen.getByLabelText('최근 교체일 (예: 2026-12-01)'), last);
  await fireEvent.changeText(screen.getByLabelText('교체 주기 (1~999)'), '2');
  await fireEvent.press(screen.getByRole('radio', { name: '주' }));
  expect(screen.getByText(`다음 교체일: ${formatDay(addDays(last, 14), today)} (최근 교체일 + 주기)`)).toBeTruthy();

  // CNS002_NextReplaceDate set by hand starts from the computed day and must stay after the last replacement.
  await fireEvent.press(screen.getByRole('radio', { name: '직접 정하기' }));
  const next = screen.getByLabelText('다음 교체일 (예: 2027-03-01)');
  expect(next.props.value).toBe(addDays(last, 14));
  await fireEvent.changeText(next, last);
  await save();
  expect(screen.getByText('다음 교체일은 최근 교체일 이후로 골라 주세요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('다음 교체일 (예: 2027-03-01)'), addDays(last, 10));
  expect(screen.getByText(`자동 계산이라면 ${formatDay(addDays(last, 14), today)}이에요. 교체를 기록하면 다시 주기대로 계산해요.`)).toBeTruthy();

  for (const name of ['1일 전', '7일 전', '14일 전', '30일 전']) await fireEvent.press(screen.getByRole('checkbox', { name }));
  // S22-K: a link is optional, so the form says the detail screen can search for one.
  const searchNote = '비워 둬도 상세 화면에서 이름·규격으로 쿠팡 최저가를 찾을 수 있어요.';
  expect(screen.getByText(searchNote)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('재구매 링크 (선택, https://…)'), 'ftp://shop.example');
  expect(screen.queryByText(searchNote)).toBeNull();
  await save();
  expect(screen.getByText('알림 시점은 5개까지 고를 수 있어요.')).toBeTruthy();
  expect(screen.getByText('구매 링크는 https://로 시작하는 주소로 입력해 주세요.')).toBeTruthy();
  expect(createConsumable).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('checkbox', { name: '30일 전' }));
  await fireEvent.changeText(screen.getByLabelText('재구매 링크 (선택, https://…)'), 'http://shop.example/filter');
  expect(screen.getByText('보안 연결(https)이 아닌 주소예요. 가능하면 https 주소를 넣어 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '구성원 other-ac' }));
  expect(screen.queryByText('담당자를 정하지 않으면 등록한 사람에게 알려요.')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('규격 (선택, 예: HF-200)'), 'HF-200');

  await save();
  expect(await screen.findByText('관련 물건이 삭제됐거나 접근할 수 없어요. 물건을 다시 골라 주세요.')).toBeTruthy();
  expect(screen.getByText('관련 물건을 아직 고르지 않았어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '물건 선택' }));
  await fireEvent.press(await screen.findByRole('button', { name: /^주방 수전, / }));
  expect(await screen.findByText('관련 물건: 주방 수전')).toBeTruthy();
  await save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('c-1'));
  const sent = {
    householdId: 'home', item: { id: 'faucet', name: '주방 수전' }, name: ' 정수 필터 ', lastReplacedOn: last, cycleValue: '2', cycleUnit: 'WEEK',
    nextReplaceOn: addDays(last, 10), assignee: 'other-account-id', reminders: [0, 1, 3, 7, 14], modelNumber: 'HF-200',
    purchaseUrl: 'http://shop.example/filter', description: '',
  };
  expect(jest.mocked(createConsumable).mock.calls).toEqual([
    [{ ...sent, item: { id: 'purifier', name: '공기청정기' } }, 'request-1'],
    [sent, 'request-2'],
  ]);
});

test('CNS002_BTN_CreateItem opens ITM-002 in place and comes back to the form', async () => {
  const onCancel = jest.fn();
  await show(<ConsumableForm householdId="home" onSaved={jest.fn()} onCancel={onCancel} />);
  await save();
  expect(screen.getByText('관련 물건을 골라 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '새 물건 등록' }));
  expect(screen.getByRole('header', { name: '새 물건 등록' })).toBeTruthy();
  expect(screen.getByLabelText('물건 이름')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(await screen.findByText('관련 물건을 아직 고르지 않았어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('CNS-002 EDIT keeps a hand-set date and stored choices, sends the version, and reloads after a conflict', async () => {
  const onSaved = jest.fn();
  const onReload = jest.fn();
  const onCancel = jest.fn();
  const consumable = stored({ last_replaced_on: addDays(today, -10), next_replace_on: addDays(today, 5), cycle_value: 1, cycle_unit: 'MONTH',
    assignee_id: 'gone-account', reminder_to: null, created_by: 'gone-account', reminders: [0, 2], purchase_url: null });
  jest.mocked(updateConsumable).mockResolvedValueOnce({ household_id: 'home', consumable_id: 'filter', version: 4, next_replace_on: addDays(today, 5), rescheduled: false } as never)
    .mockRejectedValue({ code: 'PT409', message: 'CONSUMABLE_CHANGED' });
  await show(<ConsumableForm householdId="home" consumable={consumable} onSaved={onSaved} onCancel={onCancel} onReload={onReload} />);
  expect(screen.getByRole('radio', { name: '직접 정하기', checked: true })).toBeTruthy();
  expect(screen.getByLabelText('다음 교체일 (예: 2027-03-01)').props.value).toBe(addDays(today, 5));
  expect(screen.getByRole('checkbox', { name: '2일 전', checked: true })).toBeTruthy();
  expect(await screen.findByRole('radio', { name: '구성원 gone-acc (가족 공간에서 나감)', checked: true })).toBeTruthy();
  expect(screen.getByLabelText('규격 (선택, 예: HF-200)').props.value).toBe('HF-200');

  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  await fireEvent.changeText(screen.getByLabelText('메모 (선택)'), '창가 쪽 필터');
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(screen.getByRole('header', { name: '작성 중인 내용을 버릴까요?' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '계속 작성' }));
  await fireEvent.press(screen.getByRole('radio', { name: '지정 안 함' }));
  expect(screen.getByText('등록한 사람이 가족 공간을 나가서 담당자가 없으면 알림 받을 사람이 없어요. 담당자를 정해 주세요.')).toBeTruthy();
  await save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('filter'));
  expect(updateConsumable).toHaveBeenCalledWith(expect.objectContaining({
    consumableId: 'filter', expectedVersion: 3, nextReplaceOn: addDays(today, 5), assignee: null, reminders: [0, 2], description: '창가 쪽 필터',
  }), 'request-1');

  await save();
  expect(await screen.findByText('다른 가족이 먼저 이 소모품을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: '최신 내용 다시 불러오기' }));
  expect(onReload).toHaveBeenCalledTimes(1);

  // Back to the computed date: the field goes away and the server computes it.
  await fireEvent.press(screen.getByRole('radio', { name: '자동 계산' }));
  expect(screen.queryByLabelText('다음 교체일 (예: 2027-03-01)')).toBeNull();
  expect(screen.getByText(`다음 교체일: ${formatDay(addMonths(addDays(today, -10), 1), today)} (최근 교체일 + 주기)`)).toBeTruthy();
});
