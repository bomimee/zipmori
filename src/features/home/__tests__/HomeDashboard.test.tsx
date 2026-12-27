import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listConsumables, type ConsumableSummary } from '@/features/consumables/consumables';
import { listDeadlines, type DeadlineSummary } from '@/features/deadlines/deadlines';
import { getFamilyNews, parseFamilyNews } from '@/features/news/news';
import { countUnreadNotifications } from '@/features/notifications/notifications';
import { getShoppingList, type ShoppingList } from '@/features/shopping/shopping';
import { listRoomStickers } from '@/features/stickers/room';
import { getStickerBook, parseStickerBook } from '@/features/stickers/stickers';
import { createTask, createTaskRequestId } from '@/features/tasks/tasks';
import { createThanksRequestId, listThankableTasks, sendTaskThanks, type ThankableTask } from '@/features/thanks/thanks';
import { getFamilyWish, parseWishBoard } from '@/features/wish/wish';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import { HomeDashboard } from '../HomeDashboard';
import { getHomeSummary, listHomeTasks, mergeUpcoming, type HomeTask } from '../home';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../home', () => ({ ...jest.requireActual('../home'), getHomeSummary: jest.fn(), listHomeTasks: jest.fn() }));
jest.mock('@/features/consumables/consumables', () => ({ ...jest.requireActual('@/features/consumables/consumables'), listConsumables: jest.fn() }));
jest.mock('@/features/deadlines/deadlines', () => ({ ...jest.requireActual('@/features/deadlines/deadlines'), listDeadlines: jest.fn() }));
jest.mock('@/features/notifications/notifications', () => ({
  ...jest.requireActual('@/features/notifications/notifications'), countUnreadNotifications: jest.fn(),
}));
jest.mock('@/features/stickers/stickers', () => ({ ...jest.requireActual('@/features/stickers/stickers'), getStickerBook: jest.fn() }));
jest.mock('@/features/stickers/room', () => ({ ...jest.requireActual('@/features/stickers/room'), listRoomStickers: jest.fn() }));
jest.mock('@/features/tasks/tasks', () => ({
  ...jest.requireActual('@/features/tasks/tasks'), createTask: jest.fn(), createTaskRequestId: jest.fn(),
}));
jest.mock('@/features/thanks/thanks', () => ({
  ...jest.requireActual('@/features/thanks/thanks'), listThankableTasks: jest.fn(), sendTaskThanks: jest.fn(), createThanksRequestId: jest.fn(),
}));
jest.mock('@/features/wish/wish', () => ({ ...jest.requireActual('@/features/wish/wish'), getFamilyWish: jest.fn() }));
jest.mock('@/features/shopping/shopping', () => ({ ...jest.requireActual('@/features/shopping/shopping'), getShoppingList: jest.fn() }));
jest.mock('@/features/news/news', () => ({ ...jest.requireActual('@/features/news/news'), getFamilyNews: jest.fn() }));

const today = householdToday();
const other = 'other-account-id';
const task = (id: string, title: string, extra: Partial<HomeTask> = {}): HomeTask => ({
  occurrence_id: id, task_id: `t-${id}`, title, priority: 'NORMAL', due_date: today, due_time: null, status: 'READY', overdue: false,
  assignees: ['me-account'], step_count: 0, done_step_count: 0, repeating: false, total_count: 1, ...extra,
});
const consumable = (id: string, name: string, next: string, extra: Partial<ConsumableSummary> = {}): ConsumableSummary => ({
  consumable_id: id, item_id: 'i1', item_name: '공기청정기', name, last_replaced_on: addDays(next, -90), next_replace_on: next, cycle_value: 3,
  cycle_unit: 'MONTH', status: 'DUE_SOON', days_left: 2, assignee_id: other, reminder_to: other, round: 1, version: 1,
  updated_at: '2026-12-11T00:00:00Z', total_count: 1, due_count: 1, ...extra,
});
const deadline = (id: string, title: string, expires: string, extra: Partial<DeadlineSummary> = {}): DeadlineSummary => ({
  deadline_id: id, category: 'INSURANCE', title, expires_on: expires, status: 'DUE_SOON', days_left: 2, target_member_id: null,
  assignee_id: null, visibility: 'HOUSEHOLD', owner_id: 'me-account', can_edit: true, reminder_to: 'me-account', round: 1, version: 1,
  updated_at: '2026-12-11T00:00:00Z', sort_key: expires, total_count: 2, due_count: 2, ...extra,
});
const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const show = (element: ReactElement) => render(wrap(element));
const callbacks = () => ({
  onOpenTask: jest.fn(), onOpenUpcoming: jest.fn(), onAddTask: jest.fn(), onAddItem: jest.fn(), onAddDeadline: jest.fn(),
  onViewTasks: jest.fn(), onViewCalendar: jest.fn(), onSearch: jest.fn(), onNotifications: jest.fn(), onOpenStickers: jest.fn(),
  onOpenRoom: jest.fn(), onOpenStarter: jest.fn(), onOpenWish: jest.fn(), onOpenShopping: jest.fn(), onOpenNews: jest.fn(),
});
// Synthetic hearts: 7 in all, the third sticker (10 hearts) next.
const book = parseStickerBook({ hearts: 7, today: 3, daily_limit: 10, stickers: [
  { id: 'plant', hearts_needed: 0, unlocked: true, unlocked_at: null },
  { id: 'frame', hearts_needed: 5, unlocked: true, unlocked_at: '2026-12-15T00:00:00Z' },
  { id: 'lamp', hearts_needed: 10, unlocked: false, unlocked_at: null },
] });

// S23-B: the quick line in the "내 할 일" card.
const quick = () => screen.getByLabelText('오늘 내 할 일 빠르게 추가');
const quickAdd = () => screen.getByRole('button', { name: '오늘 내 할 일로 추가' });
const receipt = { household_id: 'home', task_id: 't-new', occurrence_id: 'o-new', version: 1 };
const requestIds = () => jest.mocked(createTask).mock.calls.map(([, requestId]) => requestId);
const failedText = '할 일 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';

const filter = consumable('c1', '공기청정기 필터', addDays(today, 2));
const passport = deadline('d1', '여권', addDays(today, -3), { category: 'DOCUMENT', status: 'EXPIRED', days_left: -3, visibility: 'PRIVATE' });
const car = deadline('d2', '자동차 보험', addDays(today, 2), { category: 'CAR' });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(getHomeSummary).mockResolvedValue({ today_task_count: 2, overdue_task_count: 1, replace_count: 3, expiry_count: 1 });
  jest.mocked(listHomeTasks).mockImplementation(async (_household, view) => (view === 'MY'
    ? [task('o1', '분리수거', { overdue: true, due_date: addDays(today, -1), total_count: 6 }),
      task('o2', '화분 물주기', { repeating: true, assignees: ['me-account', other], step_count: 3, done_step_count: 1, total_count: 6 })]
    : []));
  jest.mocked(listConsumables).mockResolvedValue({ rows: [filter], next: null });
  jest.mocked(listDeadlines).mockResolvedValue({ rows: [passport, car], next: null });
  jest.mocked(countUnreadNotifications).mockResolvedValue(3);
  jest.mocked(getStickerBook).mockResolvedValue(book);
  jest.mocked(listRoomStickers).mockResolvedValue([{ sticker_id: 'plant', x: 20, y: 70, flipped: false, placed_by: other,
    placed_at: '2026-12-16T00:00:00Z', updated_by: other, updated_at: '2026-12-16T00:00:00Z', version: 1 }]);
  let requests = 0;
  jest.mocked(createTaskRequestId).mockImplementation(() => `request-${++requests}`);
  jest.mocked(createTask).mockResolvedValue(receipt);
  // S23-D: nothing the family finished lately unless a test says so.
  jest.mocked(listThankableTasks).mockResolvedValue([]);
  jest.mocked(createThanksRequestId).mockReturnValue('thanks-request');
  // S23-E: no wish written down yet unless a test says so.
  jest.mocked(getFamilyWish).mockResolvedValue(parseWishBoard({ daily_limit: 10, wish: null, granted: [] }));
  // S23-G: nothing to buy unless a test says so.
  jest.mocked(getShoppingList).mockResolvedValue({ supplies: [], items: [], bought: [] });
  // S23-J: nothing done in either week unless a test says so.
  jest.mocked(getFamilyNews).mockResolvedValue(parseFamilyNews({ today, weeks: [] }));
});
afterEach(() => { jest.restoreAllMocks(); });

test('HOM-001 shows the counts, my and shared open work, and what comes next; every card leads on', async () => {
  const on = callbacks();
  await show(<HomeDashboard householdId="home" householdName="우리 가족" {...on} />);
  expect(screen.getByRole('header', { name: '우리 가족' })).toBeTruthy();
  // S22-E: each count is a picture, a number and a word, read as the full sentence.
  expect(await screen.findByLabelText('오늘 할 일 2개 · 기한 지난 할 일 1개')).toBeTruthy();
  expect(screen.getByLabelText('교체 예정 3개 (7일 안·지남)')).toBeTruthy();
  expect(screen.getByLabelText('만료 임박 1개 (30일 안·만료됨)')).toBeTruthy();
  expect(screen.getByText('지남 1')).toBeTruthy();
  expect(listHomeTasks).toHaveBeenCalledWith('home', 'MY');
  expect(listHomeTasks).toHaveBeenCalledWith('home', 'SHARED');

  const laundry = await screen.findByRole('button', { name: '분리수거, 어제 · 예정 · 기한 지남 · 나' });
  expect(screen.getByRole('button', { name: '화분 물주기, 오늘 · 예정 · 나 외 1명 · 단계 1/3 · 반복' })).toBeTruthy();
  expect(screen.getByText('+4개 더')).toBeTruthy();
  expect(screen.getByText('함께 맡은 남은 할 일이 없어요.')).toBeTruthy();
  // S23-C: the starter kit is offered only while I have nothing left to do.
  expect(screen.queryByRole('button', { name: '생활 묶음: 자주 하는 일 고르기' })).toBeNull();
  // S23-D: nothing the family finished lately, so there is no card for it.
  expect(listThankableTasks).toHaveBeenCalledWith('home');
  expect(screen.queryByRole('header', { name: '가족이 끝낸 일' })).toBeNull();
  await fireEvent.press(laundry);
  expect(on.onOpenTask).toHaveBeenCalledWith(expect.objectContaining({ occurrence_id: 'o1' }));

  // Soonest first, late ones leading; on the same day the deadline comes before the replacement.
  const rows = (await screen.findAllByRole('button', { name: /^(여권|자동차 보험|공기청정기 필터), / })).map((row) => row.props.accessibilityLabel);
  expect(rows).toEqual([
    `여권, 만료 · 문서 · ${formatDay(addDays(today, -3), today)} · D+3 · 만료됨 · 나만 보기`,
    `자동차 보험, 만료 · 자동차 · ${formatDay(addDays(today, 2), today)} · D-2 · 만료 임박`,
    `공기청정기 필터, 교체 · ${formatDay(addDays(today, 2), today)} · D-2 · 교체 임박 · 물건 공기청정기 · 담당 구성원 other-ac`,
  ]);
  await fireEvent.press(screen.getByRole('button', { name: /^공기청정기 필터, / }));
  expect(on.onOpenUpcoming).toHaveBeenCalledWith({ kind: 'CONSUMABLE', date: filter.next_replace_on, consumable: filter });
  await fireEvent.press(screen.getByRole('button', { name: /^여권, / }));
  expect(on.onOpenUpcoming).toHaveBeenLastCalledWith({ kind: 'DEADLINE', date: passport.expires_on, deadline: passport });
  // S21-F: faces beside the rows that name an assignee (tasks, replacements); none beside deadlines.
  const hidden = { includeHiddenElements: true };
  expect(within(laundry).getByTestId('assignee-faces', hidden)).toBeTruthy();
  expect(within(screen.getByRole('button', { name: /^공기청정기 필터, / })).getByTestId('assignee-faces', hidden)).toBeTruthy();
  expect(within(screen.getByRole('button', { name: /^여권, / })).queryByTestId('assignee-faces', hidden)).toBeNull();

  expect(await screen.findByText('🔔 3')).toBeTruthy();
  // S21-C/D: the decorated room, the household's hearts and the next sticker, after the day's work.
  expect(await screen.findByLabelText('함께 모은 하트 7개, 오늘 3개')).toBeTruthy();
  expect(await screen.findByLabelText('우리집 꾸민 모습: 화분')).toBeTruthy();
  expect(listRoomStickers).toHaveBeenCalledWith('home');
  expect(screen.getByLabelText('스탠드까지 하트 3개 남았어요.')).toBeTruthy();
  expect(getStickerBook).toHaveBeenCalledWith('home');
  // S23-E: the household's wish is in that card, under the hearts and above the card's own buttons.
  const wishRow = await screen.findByRole('button', { name: '가족 소원 정하기, 함께 이루고 싶은 일을 정하고 하트를 모아요' });
  expect(getFamilyWish).toHaveBeenCalledWith('home');
  // S23-J: the week's news, under the wish.
  const newsRow = await screen.findByRole('button', { name: '주간 가족 소식, 한 주 동안 가족이 함께 한 일을 모아 보여요' });
  expect(getFamilyNews).toHaveBeenCalledWith('home');
  const homeCard = within(screen.getByRole('header', { name: '우리집' }).parent!);
  expect(homeCard.getAllByRole('button')).toEqual([wishRow, newsRow, screen.getByRole('button', { name: '우리집 꾸미기' }),
    screen.getByRole('button', { name: '스티커북 보기' })]);
  const labels = homeCard.getAllByLabelText(/./).map((entry) => entry.props.accessibilityLabel);
  expect(labels.indexOf('가족 소원 정하기, 함께 이루고 싶은 일을 정하고 하트를 모아요')).toBeGreaterThan(labels.indexOf('스탠드까지 하트 3개 남았어요.'));
  for (const [name, handler] of [['할 일 추가', on.onAddTask], ['물건 추가', on.onAddItem], ['만료 추가', on.onAddDeadline],
    ['전체 할 일', on.onViewTasks], ['일정 보기', on.onViewCalendar],
    ['물건·장소·할 일·만료일 검색', on.onSearch], ['알림함, 안 읽은 알림 3개', on.onNotifications], ['스티커북 보기', on.onOpenStickers],
    ['우리집 꾸미기', on.onOpenRoom], ['가족 소원 정하기, 함께 이루고 싶은 일을 정하고 하트를 모아요', on.onOpenWish],
    ['장보기 목록, 살 것이 없어요. 필요한 것을 적어 두세요', on.onOpenShopping],
    ['주간 가족 소식, 한 주 동안 가족이 함께 한 일을 모아 보여요', on.onOpenNews]] as const) {
    await fireEvent.press(screen.getByRole('button', { name }));
    expect(handler).toHaveBeenCalledTimes(1);
  }
});

test('HOM-001 cards fail on their own: a failed count, a failed list and a half-failed schedule leave the rest; empty cards say so', async () => {
  jest.mocked(getHomeSummary).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(
    { today_task_count: 0, overdue_task_count: 0, replace_count: 0, expiry_count: 0 });
  jest.mocked(listHomeTasks).mockImplementation(async (_household, view) => {
    if (view === 'SHARED') throw new Error('offline');
    return [];
  });
  jest.mocked(listConsumables).mockRejectedValue(new Error('offline'));
  jest.mocked(countUnreadNotifications).mockRejectedValue(new Error('offline'));
  jest.mocked(getStickerBook).mockRejectedValue({ code: 'PGRST202', message: 'Could not find the function' });
  jest.mocked(listRoomStickers).mockRejectedValue({ code: 'PGRST202', message: 'Could not find the function' });
  jest.mocked(getFamilyWish).mockRejectedValue({ code: 'PGRST202', message: 'Could not find the function' });
  jest.mocked(getFamilyNews).mockRejectedValue({ code: 'PGRST202', message: 'Could not find the function' });
  const on = callbacks();
  await show(<HomeDashboard householdId="home" householdName="우리 가족" {...on} />);

  expect(await screen.findByRole('button', { name: '오늘 현황 다시 불러오기' })).toBeTruthy();
  expect(await screen.findByText('남은 할 일이 없어요!')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '생활 묶음: 자주 하는 일 고르기' }));
  expect(on.onOpenStarter).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('button', { name: '공동 작업 다시 불러오기' })).toBeTruthy();
  expect(await screen.findByText('소모품 교체 일정을 불러오지 못했어요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: /^여권, / })).toBeTruthy();
  expect(screen.getByRole('button', { name: '알림함' })).toBeTruthy();
  expect(screen.getByText('🔔 알림')).toBeTruthy();
  // Hearts are a hint like the badge: before the server has them, the card explains them and the book still opens.
  expect(await screen.findByText('할 일을 마치면 가족 하트가 쌓이고, 하트가 모이면 스티커가 열려요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '스티커북 보기' }));
  expect(on.onOpenStickers).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText(/^우리집 꾸민 모습/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '우리집 꾸미기' }));
  expect(on.onOpenRoom).toHaveBeenCalledTimes(1);
  // S23-E: the wish is a hint too. Where it cannot be read the card is simply without it.
  expect(getFamilyWish).toHaveBeenCalledWith('home');
  // S23-J: so is the week's news.
  expect(getFamilyNews).toHaveBeenCalledWith('home');
  expect(within(screen.getByRole('header', { name: '우리집' }).parent!).getAllByRole('button')).toHaveLength(2);
  expect(screen.queryByRole('button', { name: /소원/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /가족 소식/ })).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '오늘 현황 다시 불러오기' }));
  expect(await screen.findByLabelText('오늘 할 일 0개')).toBeTruthy();
  expect(screen.queryByText(/^지남/)).toBeNull();

  // Nothing from the half that loaded is not "nothing upcoming" while the other half failed.
  jest.mocked(listDeadlines).mockResolvedValue({ rows: [], next: null });
  await fireEvent.press(screen.getByRole('button', { name: '다시 불러오기' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /^여권, / })).toBeNull());
  expect(screen.getByText('소모품 교체 일정을 불러오지 못했어요.')).toBeTruthy();
  expect(screen.queryByText('다가오는 교체·만료·생일 일정이 없어요.')).toBeNull();
  jest.mocked(listConsumables).mockResolvedValue({ rows: [], next: null });
  await fireEvent.press(screen.getByRole('button', { name: '다시 불러오기' }));
  expect(await screen.findByText('다가오는 교체·만료·생일 일정이 없어요.')).toBeTruthy();

  jest.mocked(listDeadlines).mockRejectedValue(new Error('offline'));
  jest.mocked(listConsumables).mockRejectedValue(new Error('offline'));
  await screen.unmount();
  await show(<HomeDashboard householdId="home" householdName="우리 가족" {...callbacks()} />);
  expect(await screen.findByRole('button', { name: '다가오는 일정 다시 불러오기' })).toBeTruthy();
});

test('HOM-001 reads again when the tab is shown, so a completion or renewal shows in the counts', async () => {
  const on = callbacks();
  const view = await show(<HomeDashboard householdId="home" householdName="우리 가족" {...on} />);
  expect(await screen.findByLabelText('오늘 할 일 2개 · 기한 지난 할 일 1개')).toBeTruthy();
  expect(await screen.findByText('🔔 3')).toBeTruthy();
  jest.mocked(getHomeSummary).mockResolvedValue({ today_task_count: 1, overdue_task_count: 0, replace_count: 3, expiry_count: 0 });
  jest.mocked(countUnreadNotifications).mockResolvedValue(0);
  jest.mocked(getFamilyWish).mockResolvedValue(parseWishBoard({ daily_limit: 10, granted: [], wish: {
    id: 'w1', title: '치킨 파티', hearts_needed: 100, hearts: 37, created_by: other, created_at: '2026-12-20T03:00:00Z', version: 1 } }));
  jest.mocked(getFamilyNews).mockResolvedValue(parseFamilyNews({ today, weeks: [{ tasks_done: 2 }] }));
  await view.rerender(<SafeAreaProvider initialMetrics={{
    frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
  }}><HomeDashboard householdId="home" householdName="우리 가족" refreshSignal={1} {...on} /></SafeAreaProvider>);
  expect(await screen.findByLabelText('오늘 할 일 1개')).toBeTruthy();
  expect(screen.getByLabelText('만료 임박 0개 (30일 안·만료됨)')).toBeTruthy();
  expect(await screen.findByRole('button', { name: '알림함, 안 읽은 알림 0개' })).toBeTruthy();
  await waitFor(() => expect(listHomeTasks).toHaveBeenCalledTimes(4));
  expect(listConsumables).toHaveBeenCalledTimes(2);
  expect(listThankableTasks).toHaveBeenCalledTimes(2);
  // S23-E: so does the wish, written down on its own screen meanwhile.
  expect(await screen.findByRole('button', { name: '소원: 치킨 파티, 하트 37/100 · 63개 남았어요' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^가족 소원 정하기, / })).toBeNull();
  expect(getFamilyWish).toHaveBeenCalledTimes(2);
  // S23-G: and what there is to buy.
  expect(getShoppingList).toHaveBeenCalledTimes(2);
  // S23-J: and the week's news, with the task just finished in it.
  expect(await screen.findByRole('button', { name: '주간 가족 소식, 이번 주 함께 한 일 2개' })).toBeTruthy();
  expect(getFamilyNews).toHaveBeenCalledTimes(2);
});

test('S23-B a name typed on the home is saved as my task for today; the count and my list read again, and the same name again is a new task', async () => {
  await show(<HomeDashboard householdId="home" householdName="우리 가족" {...callbacks()} />);
  expect(await screen.findByRole('button', { name: /^분리수거, / })).toBeTruthy();
  expect(await screen.findByLabelText('함께 모은 하트 7개, 오늘 3개')).toBeTruthy();
  expect(quickAdd()).toBeDisabled();

  jest.mocked(getHomeSummary).mockResolvedValue({ today_task_count: 3, overdue_task_count: 1, replace_count: 3, expiry_count: 1 });
  jest.mocked(listHomeTasks).mockImplementation(async (_household, view) => (view === 'MY' ? [task('o9', '우유 사기')] : []));
  await fireEvent.changeText(quick(), '  우유 사기 ');
  await fireEvent.press(quickAdd());
  expect(await screen.findByText('오늘 내 할 일에 추가했어요: 우유 사기')).toBeTruthy();
  // The form's defaults (TSK-002): today, me alone, normal priority, reminders on.
  expect(jest.mocked(createTask).mock.calls).toEqual([[{
    householdId: 'home', title: '우유 사기', description: '', priority: 'NORMAL', dueDate: today, dueTime: '', assignees: ['me-account'],
    item: null, notify: true, picture: null,
  }, 'request-1']]);
  expect(quick().props.value).toBe('');
  // The new row and today's count show without leaving the tab; cards the task is not part of are left alone.
  expect(await screen.findByRole('button', { name: '우유 사기, 오늘 · 예정 · 나' })).toBeTruthy();
  expect(await screen.findByLabelText('오늘 할 일 3개 · 기한 지난 할 일 1개')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^분리수거, / })).toBeNull();
  expect(jest.mocked(listHomeTasks).mock.calls.map(([, view]) => view).sort()).toEqual(['MY', 'MY', 'SHARED']);
  expect(listConsumables).toHaveBeenCalledTimes(1);
  expect(getStickerBook).toHaveBeenCalledTimes(1);

  // Typing the next one clears what was said about the last; the done key adds as well.
  await fireEvent.changeText(quick(), '우유 사기');
  expect(screen.queryByText('오늘 내 할 일에 추가했어요: 우유 사기')).toBeNull();
  await fireEvent(quick(), 'submitEditing');
  expect(await screen.findByText('오늘 내 할 일에 추가했어요: 우유 사기')).toBeTruthy();
  expect(requestIds()).toEqual(['request-1', 'request-2']);
  await waitFor(() => expect(getHomeSummary).toHaveBeenCalledTimes(3));
});

test('S23-B a failed quick add keeps the name and says why; trying again is the same request, a changed name a new one', async () => {
  jest.mocked(createTask).mockRejectedValueOnce(new Error('offline'));
  await show(<HomeDashboard householdId="home" householdName="우리 가족" {...callbacks()} />);
  expect(await screen.findByRole('button', { name: /^분리수거, / })).toBeTruthy();
  await fireEvent.changeText(quick(), '우유 사기');
  await fireEvent.press(quickAdd());
  expect(await screen.findByText(failedText)).toBeTruthy();
  expect(quick().props.value).toBe('우유 사기');
  expect(screen.queryByText(/추가했어요/)).toBeNull();
  // Nothing was saved, so nothing reads again.
  expect(getHomeSummary).toHaveBeenCalledTimes(1);
  expect(listHomeTasks).toHaveBeenCalledTimes(2);

  await fireEvent.press(quickAdd());
  expect(await screen.findByText('오늘 내 할 일에 추가했어요: 우유 사기')).toBeTruthy();
  expect(screen.queryByText(failedText)).toBeNull();
  expect(requestIds()).toEqual(['request-1', 'request-1']);
  expect(quick().props.value).toBe('');
  await waitFor(() => expect(getHomeSummary).toHaveBeenCalledTimes(2));

  jest.mocked(createTask).mockRejectedValueOnce({ message: 'TypeError: Network request failed' });
  await fireEvent.changeText(quick(), '빵 사기');
  await fireEvent.press(quickAdd());
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.changeText(quick(), '빵 사기 2개');
  expect(screen.queryByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeNull();
  await fireEvent.press(quickAdd());
  expect(await screen.findByText('오늘 내 할 일에 추가했어요: 빵 사기 2개')).toBeTruthy();
  expect(requestIds()).toEqual(['request-1', 'request-1', 'request-2', 'request-3']);
});

test('S23-B while a quick add is being saved a second press is ignored, and a name typed meanwhile stays', async () => {
  let finish: (saved: typeof receipt) => void = () => {};
  jest.mocked(createTask).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await show(<HomeDashboard householdId="home" householdName="우리 가족" {...callbacks()} />);
  expect(await screen.findByRole('button', { name: /^분리수거, / })).toBeTruthy();
  await fireEvent.changeText(quick(), '우유 사기');
  await fireEvent.press(quickAdd());
  expect(quickAdd()).toBeDisabled();
  await fireEvent(quick(), 'submitEditing');
  expect(createTask).toHaveBeenCalledTimes(1);

  await fireEvent.changeText(quick(), '빵 사기');
  await act(async () => { finish(receipt); });
  expect(await screen.findByText('오늘 내 할 일에 추가했어요: 우유 사기')).toBeTruthy();
  expect(quick().props.value).toBe('빵 사기');
  expect(quickAdd()).toBeEnabled();
  await fireEvent.press(quickAdd());
  expect(await screen.findByText('오늘 내 할 일에 추가했어요: 빵 사기')).toBeTruthy();
  expect(requestIds()).toEqual(['request-1', 'request-2']);
});

test('S23-B a home left open past midnight saves a quick task under the new day', async () => {
  // Only the clock is replaced; timers and promises run as usual.
  jest.useFakeTimers({
    now: new Date('2026-12-23T14:59:00Z'),
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
      'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
  try {
    // 23:59 in Seoul on the 23rd.
    expect(householdToday()).toBe('2026-12-23');
    await show(<HomeDashboard householdId="home" householdName="우리 가족" {...callbacks()} />);
    expect(await screen.findByRole('button', { name: /^분리수거, / })).toBeTruthy();
    await fireEvent.changeText(quick(), '우유 사기');
    jest.setSystemTime(new Date('2026-12-23T15:00:30Z'));
    await fireEvent.press(quickAdd());
    expect(await screen.findByText('오늘 내 할 일에 추가했어요: 우유 사기')).toBeTruthy();
    expect(jest.mocked(createTask).mock.calls[0][0]).toMatchObject({ title: '우유 사기', dueDate: '2026-12-24' });
  } finally {
    jest.useRealTimers();
  }
});

test('S23-D what the family finished sits after the work and before the schedule: one tap thanks its doer, the row opens that task, and the answer lasts for this visit', async () => {
  const dishes: ThankableTask = { occurrence_id: 'o-dishes', title: '설거지', completed_by: other, completed_at: `${today}T03:00:00Z` };
  jest.mocked(listThankableTasks).mockResolvedValueOnce([dishes]).mockResolvedValue([]);
  jest.mocked(sendTaskThanks).mockResolvedValue({ household_id: 'home', occurrence_id: 'o-dishes', recipient_id: other, sent: true });
  const on = callbacks();
  const view = await show(<HomeDashboard householdId="home" householdName="우리 가족" {...on} />);
  const row = await screen.findByRole('button', { name: '설거지, 구성원 other-ac · 오늘 완료' });
  expect(listThankableTasks).toHaveBeenCalledWith('home');
  expect(screen.getByRole('header', { name: '가족이 끝낸 일' })).toBeTruthy();
  // Below the task cards and their 전체 할 일, above the schedule: the two plain buttons have no label of their own.
  await screen.findByRole('button', { name: /^여권, / });
  expect(screen.getAllByRole('button', { name: /^(전체 할 일|설거지, 구성원 other-ac · 오늘 완료|일정 보기)$/ }).map((button) => button.props.accessibilityLabel))
    .toEqual([undefined, '설거지, 구성원 other-ac · 오늘 완료', undefined]);
  await fireEvent.press(row);
  expect(on.onOpenTask.mock.calls).toEqual([[{ occurrence_id: 'o-dishes' }]]);

  await fireEvent.press(screen.getByRole('button', { name: '구성원 other-ac님에게 고마워요 보내기: 설거지' }));
  expect(await screen.findByText('구성원 other-ac님에게 고마워요를 보냈어요. (설거지)')).toBeTruthy();
  expect(jest.mocked(sendTaskThanks).mock.calls).toEqual([[{ householdId: 'home', occurrenceId: 'o-dishes' }, 'thanks-request']]);
  await waitFor(() => expect(listThankableTasks).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('button', { name: /^설거지, / })).toBeNull();
  // A thanks changes no count and no list of work: the other cards are not read again.
  expect(getHomeSummary).toHaveBeenCalledTimes(1);
  expect(listHomeTasks).toHaveBeenCalledTimes(2);

  // Shown again: the list is read with the rest of the home, and with nothing left to thank the card and its answer go.
  await view.rerender(wrap(<HomeDashboard householdId="home" householdName="우리 가족" refreshSignal={1} {...on} />));
  await waitFor(() => expect(screen.queryByRole('header', { name: '가족이 끝낸 일' })).toBeNull());
  expect(screen.queryByText('구성원 other-ac님에게 고마워요를 보냈어요. (설거지)')).toBeNull();
  expect(listThankableTasks).toHaveBeenCalledTimes(3);
});

test('S23-G the shopping row sits between what the family finished and the schedule: it counts what waits, leads to the list, and is not there while the list cannot be read', async () => {
  const dishes: ThankableTask = { occurrence_id: 'o-dishes', title: '설거지', completed_by: other, completed_at: `${today}T03:00:00Z` };
  jest.mocked(listThankableTasks).mockResolvedValue([dishes]);
  let answer: (list: ShoppingList) => void = () => {};
  jest.mocked(getShoppingList).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  const on = callbacks();
  const view = await show(<HomeDashboard householdId="home" householdName="우리 가족" {...on} />);
  // While the list is read the rest of the home is there, without the row.
  await screen.findByRole('button', { name: /^여권, / });
  await screen.findByRole('button', { name: /^설거지, / });
  expect(screen.queryByRole('button', { name: /^장보기 목록/ })).toBeNull();
  expect(getShoppingList).toHaveBeenCalledTimes(1);
  expect(getShoppingList).toHaveBeenCalledWith('home');
  await act(async () => { answer({
    supplies: [{ consumable_id: 'c1', round: 1, title: '공기청정기 필터', item_name: '공기청정기', days_left: 2, status: 'DUE_SOON', model_number: null, purchase_url: null }],
    items: [{ id: 's1', title: '우유', created_by: other }, { id: 's2', title: '달걀', created_by: 'me-account' }],
    bought: [{ id: 's3', title: '쌀', consumable_id: null, bought_by: other, bought_at: `${today}T01:00:00Z` }],
  }); });
  const name = '장보기 목록, 살 것 3개 · 공기청정기 필터, 우유 외 1개';
  const row = screen.getByRole('button', { name });
  // Below what the family finished, above the schedule: the two plain buttons have no label of their own.
  expect(screen.getAllByRole('button', { name: /^(전체 할 일|설거지, 구성원 other-ac · 오늘 완료|장보기 목록, .*|일정 보기)$/ }).map((button) => button.props.accessibilityLabel))
    .toEqual([undefined, '설거지, 구성원 other-ac · 오늘 완료', name, undefined]);
  // A row of its own, not a line of the schedule card.
  const schedule = screen.getByRole('header', { name: '다가오는 일정' }).parent!;
  expect(within(schedule).getByRole('button', { name: '일정 보기' })).toBeTruthy();
  expect(within(schedule).queryByRole('button', { name })).toBeNull();
  await fireEvent.press(row);
  expect(on.onOpenShopping).toHaveBeenCalledTimes(1);
  // The row reads its own list only.
  expect(getShoppingList).toHaveBeenCalledTimes(1);
  expect(getHomeSummary).toHaveBeenCalledTimes(1);

  // Shown again with a server that does not have the list: the row goes, without an error, and the rest stays.
  jest.mocked(getShoppingList).mockRejectedValueOnce({ code: 'PGRST202', message: 'Could not find the function' });
  await view.rerender(wrap(<HomeDashboard householdId="home" householdName="우리 가족" refreshSignal={1} {...on} />));
  await waitFor(() => expect(screen.queryByRole('button', { name: /^장보기 목록/ })).toBeNull());
  expect(getShoppingList).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: '일정 보기' })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^설거지, / })).toBeTruthy();
});

test('S23-K a task with a picture shows it in its home row before the faces, mine and the family\'s; the row reads as before', async () => {
  jest.mocked(listHomeTasks).mockImplementation(async (_household, view) => (view === 'MY'
    ? [task('o1', '설거지', { picture: 'DISHES' }), task('o2', '분리수거', { picture: null }), task('o3', '새 그림', { picture: 'UNICORN' })]
    : [task('o4', '장보기', { picture: 'SHOPPING', assignees: [other] })]));
  await show(<HomeDashboard householdId="home" householdName="우리 가족" {...callbacks()} />);
  const hidden = { includeHiddenElements: true };
  const dishes = await screen.findByRole('button', { name: '설거지, 오늘 · 예정 · 나' });
  expect(within(within(dishes).getByTestId('task-picture', hidden)).getByText('🍽️', hidden)).toBeTruthy();
  expect(within(dishes).getByTestId('assignee-faces', hidden)).toBeTruthy();
  for (const name of [/^분리수거, /, /^새 그림, /]) expect(within(screen.getByRole('button', { name })).queryByTestId('task-picture', hidden)).toBeNull();
  expect(within(within(screen.getByRole('button', { name: /^장보기, / })).getByTestId('task-picture', hidden)).getByText('🛒', hidden)).toBeTruthy();
  expect(screen.getAllByTestId('task-picture', hidden)).toHaveLength(2);
});

test('upcoming entries merge by date, deadline before replacement on a day, then by name, up to five', () => {
  const later = consumable('c2', '정수기 필터', addDays(today, 9));
  const sameDay = consumable('c3', '가습기 필터', addDays(today, 2));
  const merged = mergeUpcoming([later, filter, sameDay], [car, passport, deadline('d3', '전세 계약', addDays(today, 30))]);
  expect(merged.map((entry) => (entry.kind === 'CONSUMABLE' ? entry.consumable.name : entry.deadline.title)))
    .toEqual(['여권', '자동차 보험', '가습기 필터', '공기청정기 필터', '정수기 필터']);
  expect(mergeUpcoming([later], [], 1)).toHaveLength(1);
});
