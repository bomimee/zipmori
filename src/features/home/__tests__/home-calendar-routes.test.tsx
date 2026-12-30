import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Home from '../../../../app/(tabs)';
import Family from '../../../../app/(tabs)/family';
import Shopping from '../../../../app/(tabs)/shopping';
import DeadlinesRoute from '../../../../app/deadlines';
import NewDeadlineRoute from '../../../../app/deadlines/new';
import NewTaskRoute from '../../../../app/tasks/new';
import StickersRoute from '../../../../app/stickers';
import RoomRoute from '../../../../app/room';
import WishRoute from '../../../../app/wish';
import NewsRoute from '../../../../app/news';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { dayCellLabel, listCalendarEvents, monthStart, type CalendarEvent } from '@/features/calendar/calendar';
import { listDeadlines } from '@/features/deadlines/deadlines';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { getFamilyNews, parseFamilyNews } from '@/features/news/news';
import { getFridge } from '@/features/fridge/fridge';
import { getShoppingList } from '@/features/shopping/shopping';
import { listRoomStickers } from '@/features/stickers/room';
import { getStickerBook, parseStickerBook } from '@/features/stickers/stickers';
import { listThankableTasks } from '@/features/thanks/thanks';
import { getFamilyWish, parseWishBoard } from '@/features/wish/wish';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import { getHomeSummary, listUpcoming } from '../home';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
  listHouseholdMembers: jest.fn().mockResolvedValue([{ household_id: 'synthetic-home', user_id: 'synthetic-account', role: 'ADMIN', joined_at: '2026-01-01T00:00:00Z' }]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../home', () => ({ ...jest.requireActual('../home'), getHomeSummary: jest.fn(), listUpcoming: jest.fn() }));
jest.mock('@/features/calendar/markColorStorage', () => ({ readStoredMarkColors: jest.fn().mockResolvedValue(null), writeStoredMarkColors: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/features/calendar/calendar', () => ({ ...jest.requireActual('@/features/calendar/calendar'), listCalendarEvents: jest.fn() }));
jest.mock('@/features/deadlines/deadlines', () => ({ ...jest.requireActual('@/features/deadlines/deadlines'), listDeadlines: jest.fn() }));
jest.mock('@/features/stickers/stickers', () => ({ ...jest.requireActual('@/features/stickers/stickers'), getStickerBook: jest.fn() }));
jest.mock('@/features/stickers/room', () => ({ ...jest.requireActual('@/features/stickers/room'), listRoomStickers: jest.fn() }));
jest.mock('@/features/thanks/thanks', () => ({ ...jest.requireActual('@/features/thanks/thanks'), listThankableTasks: jest.fn() }));
jest.mock('@/features/wish/wish', () => ({ ...jest.requireActual('@/features/wish/wish'), getFamilyWish: jest.fn() }));
jest.mock('@/features/shopping/shopping', () => ({ ...jest.requireActual('@/features/shopping/shopping'), getShoppingList: jest.fn() }));
jest.mock('@/features/fridge/fridge', () => ({ ...jest.requireActual('@/features/fridge/fridge'), getFridge: jest.fn() }));
jest.mock('@/features/news/news', () => ({ ...jest.requireActual('@/features/news/news'), getFamilyNews: jest.fn() }));

const today = householdToday();
// A day of this month other than today, so a prefilled date cannot be mistaken for the form's default.
const picked = today.endsWith('-01') ? addDays(today, 1) : monthStart(today);
/** The add buttons name the chosen day, without its weekday (S24-C). */
const pickedWord = formatDay(picked, today).replace(/ \(.\)$/, '');
const event = (kind: CalendarEvent['kind'], id: string, title: string, assignees: string[] = []): CalendarEvent => ({
  kind, id, title, event_date: today, event_time: null, status: kind === 'TASK' ? 'READY' : 'DUE_SOON', late: false, assignees,
  item_name: kind === 'CONSUMABLE' ? '공기청정기' : null, category: kind === 'DEADLINE' ? 'CAR' : null,
  visibility: kind === 'DEADLINE' ? 'HOUSEHOLD' : null, repeating: false,
});

beforeEach(() => {
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(getHomeSummary).mockResolvedValue({ today_task_count: 1, overdue_task_count: 0, replace_count: 0, expiry_count: 1 });
  jest.mocked(listUpcoming).mockResolvedValue({ entries: [{
    kind: 'CONSUMABLE', date: today, consumable: {
      consumable_id: 'c1', item_id: 'i1', item_name: '공기청정기', name: '공기청정기 필터', last_replaced_on: addDays(today, -90),
      next_replace_on: today, cycle_value: 3, cycle_unit: 'MONTH', status: 'DUE_SOON', days_left: 0, assignee_id: null,
      reminder_to: 'synthetic-account', round: 1, version: 1, updated_at: '2026-12-11T00:00:00Z', total_count: 1, due_count: 1,
    },
  }, {
    kind: 'DEADLINE', date: today, deadline: {
      deadline_id: 'd1', category: 'CAR', title: '자동차 보험', expires_on: today, status: 'DUE_SOON', days_left: 0, target_member_id: null,
      assignee_id: null, visibility: 'HOUSEHOLD', owner_id: 'synthetic-account', can_edit: true, reminder_to: 'synthetic-account', round: 1,
      version: 1, updated_at: '2026-12-11T00:00:00Z', sort_key: today, total_count: 1, due_count: 1,
    },
  }], failed: [] });
  jest.mocked(listCalendarEvents).mockResolvedValue([event('TASK', 'o1', '세탁소', ['other-synthetic-account', 'synthetic-account']), event('CONSUMABLE', 'c1', '공기청정기 필터'), event('DEADLINE', 'd1', '자동차 보험')]);
  jest.mocked(listDeadlines).mockResolvedValue({ rows: [], next: null });
  jest.mocked(getStickerBook).mockResolvedValue(parseStickerBook({ hearts: 2, today: 2, daily_limit: 10, stickers: [
    { id: 'plant', hearts_needed: 0, unlocked: true, unlocked_at: null }, { id: 'frame', hearts_needed: 5, unlocked: false, unlocked_at: null },
  ] }));
  jest.mocked(listRoomStickers).mockResolvedValue([]);
  jest.mocked(listThankableTasks).mockResolvedValue([]);
  jest.mocked(getFamilyWish).mockResolvedValue(parseWishBoard({ daily_limit: 10, granted: [], wish: {
    id: 'w1', title: '치킨 파티', hearts_needed: 100, hearts: 37, created_by: 'synthetic-account', created_at: `${today}T00:00:00Z`, version: 1 } }));
  jest.mocked(getShoppingList).mockResolvedValue({ supplies: [], items: [{ id: 's1', title: '우유', created_by: 'synthetic-account' }], bought: [] });
  jest.mocked(getFridge).mockResolvedValue([{ id: 'f1', title: '두부', place: 'FRIDGE', use_by: today, days_left: 0, version: 1, suggested: false, days_kept: 1, bought_on: null }]);
  jest.mocked(getFamilyNews).mockResolvedValue(parseFamilyNews({ today, weeks: [{ tasks_done: 3, thanks: 1, top_tasks: [{ title: '분리수거', count: 2 }] }] }));
});

function Providers({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <AuthProvider><HouseholdProvider>{children}</HouseholdProvider></AuthProvider>
  </SafeAreaProvider>;
}
const stub = (text: string) => function Stub() { return <Text>{text}</Text>; };
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': TabLayout, '(tabs)/index': Home, '(tabs)/tasks': stub('집안일 목록'), '(tabs)/shopping': Shopping,
  '(tabs)/family': Family,
  'deadlines/index': DeadlinesRoute, 'deadlines/new': NewDeadlineRoute, 'deadlines/[id]': stub('만료일 상세'),
  'tasks/new': NewTaskRoute, 'tasks/[id]': stub('집안일 상세'), 'consumables/[id]': stub('소모품 상세'), 'items/new': stub('물건 등록'),
  start: stub('시작 화면'), households: stub('가족 공간 선택'), stickers: StickersRoute, room: RoomRoute,
  wish: WishRoute, news: NewsRoute, 'settings/profile': stub('내 프로필 화면'), 'consumables/index': stub('소모품 목록'),
};
async function backTo(pathname: string) {
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname(pathname));
}

test('HOM-001 leads to each next step: my profile, a shared task and the other dates of the schedule, an upcoming date and every add', async () => {
  await renderRouter(routes, { initialUrl: '/', wrapper: Providers });
  expect(await screen.findByLabelText('오늘 집안일 1개')).toBeTruthy();
  const steps: [RegExp | string, string][] = [
    ['우리 가족, 내 프로필', '/settings/profile'],
    // S24-A: the schedule of the chosen day, where the family's shared task shows as one.
    ['세탁소, 공동 집안일 · 예정 · 나 외 1명', '/tasks/o1'], ['만료일 관리', '/deadlines'], ['소모품 교체 관리', '/consumables'],
    // What comes next, by date.
    [/^자동차 보험, 만료 · 자동차 · /, '/deadlines/d1'], [/^공기청정기 필터, 교체 · 오늘 · /, '/consumables/c1'],
    ['집안일 추가', '/tasks/new'], ['물건 추가', '/items/new'], ['만료 추가', '/deadlines/new'], ['스티커북 보기', '/stickers'],
    ['우리집 꾸미기', '/room'], ['소원: 치킨 파티, 하트 37/100 · 63개 남았어요', '/wish'], ['장보기 목록, 살 것 1개 · 우유', '/shopping'],
    // S24-K-A: the same tab, opened at the fridge; the list after it opens at the list again.
    ['냉장고, 먼저 먹을 것 1개 · 두부', '/shopping?view=fridge'], ['장보기 목록, 살 것 1개 · 우유', '/shopping'],
    ['주간 가족 소식, 이번 주 함께 한 일 3개 · 고마워요 1번', '/news'],
  ];
  for (const [name, pathname] of steps) {
    await fireEvent.press(await screen.findByRole('button', { name }));
    await waitFor(() => expect(screen).toHavePathname(pathname.split('?')[0]));
    if (pathname === '/shopping?view=fridge') {
      expect(await screen.findByRole('header', { name: '냉장고에 있는 것 1개' })).toBeTruthy();
      expect(screen).toHaveSearchParams({ view: 'fridge' });
    }
    if (pathname === '/stickers') expect(await screen.findByRole('header', { name: '모은 스티커 1 / 2' })).toBeTruthy();
    if (pathname === '/room') expect(await screen.findByRole('button', { name: '화분 놓기' })).toBeTruthy();
    // S23-E: the wish screen of the same household, under the stack's back header.
    if (pathname === '/wish') {
      expect(await screen.findByRole('header', { name: '지금 소원' })).toBeTruthy();
      expect(screen.getByText('가족 소원')).toBeTruthy();
      expect(screen.getByText('내가 적은 소원이에요. 오늘부터 모은 하트를 세요.')).toBeTruthy();
      // Left for another screen and shown again, it reads the board again.
      const reads = jest.mocked(getFamilyWish).mock.calls.length;
      await act(async () => { router.push('/room'); });
      await waitFor(() => expect(screen).toHavePathname('/room'));
      await backTo('/wish');
      await waitFor(() => expect(jest.mocked(getFamilyWish).mock.calls.length).toBe(reads + 1));
    }
    // S23-G, a tab since S24-A: the list of the same household; the line is mine, as the session says.
    if (pathname === '/shopping') {
      expect(await screen.findByRole('header', { name: '살 것 1개' })).toBeTruthy();
      expect(screen.getByRole('header', { name: '장보기' })).toBeTruthy();
      expect(screen.getByRole('checkbox', { name: '우유 샀어요, 적은 사람: 나', checked: false })).toBeTruthy();
    }
    // S23-J: the news of the same household, under the stack's back header; shown again, it is read again.
    if (pathname === '/news') {
      expect(await screen.findByRole('header', { name: '이번 주' })).toBeTruthy();
      expect(screen.getByRole('header', { name: '주간 가족 소식' })).toBeTruthy();
      expect(screen.getByLabelText('집안일 3개를 끝냈어요')).toBeTruthy();
      expect(screen.getByText('자주 한 일: 분리수거 2번')).toBeTruthy();
      const reads = jest.mocked(getFamilyNews).mock.calls.length;
      await act(async () => { router.push('/room'); });
      await waitFor(() => expect(screen).toHavePathname('/room'));
      await backTo('/news');
      await waitFor(() => expect(jest.mocked(getFamilyNews).mock.calls.length).toBe(reads + 1));
    }
    await backTo('/');
  }
  expect(getStickerBook).toHaveBeenCalledWith('synthetic-home');
  // The home row and the wish screen both read the board of the household in use, and no other.
  expect(jest.mocked(getFamilyWish).mock.calls.length).toBeGreaterThan(2);
  expect(jest.mocked(getFamilyWish).mock.calls.filter(([household]) => household !== 'synthetic-home')).toEqual([]);
  // So do the home row and the shopping list.
  expect(jest.mocked(getShoppingList).mock.calls.length).toBeGreaterThan(2);
  expect(jest.mocked(getShoppingList).mock.calls.filter(([household]) => household !== 'synthetic-home')).toEqual([]);
  // And the home row and the news.
  expect(jest.mocked(getFamilyNews).mock.calls.length).toBeGreaterThan(2);
  expect(jest.mocked(getFamilyNews).mock.calls.filter(([household]) => household !== 'synthetic-home')).toEqual([]);
});

test('S23-D HOM-001 a task the family finished opens at its detail, and the home asks again what is left to thank for on return', async () => {
  jest.mocked(listThankableTasks).mockResolvedValue([{ occurrence_id: 'o-done', title: '설거지', completed_by: 'other-synthetic-account', completed_at: `${today}T03:00:00Z` }]);
  await renderRouter(routes, { initialUrl: '/', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '설거지, 구성원 other-sy · 오늘 완료' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/o-done'));
  expect(jest.mocked(listThankableTasks).mock.calls).toEqual([['synthetic-home']]);
  // The thanks may have been sent from the detail: back on the home the list is read again.
  jest.mocked(listThankableTasks).mockResolvedValue([]);
  await backTo('/');
  await waitFor(() => expect(screen.queryByRole('header', { name: '가족이 끝낸 일' })).toBeNull());
  expect(jest.mocked(listThankableTasks).mock.calls).toEqual([['synthetic-home'], ['synthetic-home']]);
});

test('S24-A CAL-001 on the home opens each kind of event at its own detail and adds on the chosen day', async () => {
  await renderRouter(routes, { initialUrl: '/', wrapper: Providers });
  const kinds: [RegExp, string][] = [[/^세탁소, /, '/tasks/o1'], [/^공기청정기 필터, 교체 · 교체 임박 · /, '/consumables/c1'],
    [/^자동차 보험, 만료 · 만료 임박 · /, '/deadlines/d1']];
  for (const [name, pathname] of kinds) {
    await fireEvent.press(await screen.findByRole('button', { name }));
    await waitFor(() => expect(screen).toHavePathname(pathname));
    await backTo('/');
  }

  await fireEvent.press(await screen.findByRole('button', { name: dayCellLabel(picked, today, undefined) }));
  await fireEvent.press(screen.getByRole('button', { name: `${pickedWord} 집안일 등록` }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/new'));
  expect(screen).toHaveSearchParams({ due: picked });
  expect((await screen.findByLabelText('기한 (선택, 예: 2026-03-01)')).props.value).toBe(picked);
  await backTo('/');
  await fireEvent.press(await screen.findByRole('button', { name: `${pickedWord} 만료 등록` }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/new'));
  expect(screen).toHaveSearchParams({ expires: picked });
  expect((await screen.findByLabelText('만료일 (예: 2027-03-01)')).props.value).toBe(picked);
});

test('a date link that is not a real day is ignored', async () => {
  await renderRouter(routes, { initialUrl: '/tasks/new?due=2027-02-30', wrapper: Providers });
  expect((await screen.findByLabelText('기한 (선택, 예: 2026-03-01)')).props.value).toBe(today);
  await act(async () => { router.replace('/deadlines/new?expires=soon'); });
  expect((await screen.findByLabelText('만료일 (예: 2027-03-01)')).props.value).toBe('');
});

test('S24-A 달력으로 보기 on EXP-001 leads to the home: back to the one it was opened from, from another tab, and from the list opened by its address', async () => {
  await renderRouter(routes, { initialUrl: '/', wrapper: Providers });
  const toCalendar = async () => {
    await fireEvent.press(await screen.findByRole('button', { name: '달력으로 보기' }));
    await waitFor(() => expect(screen).toHavePathname('/'));
    expect(await screen.findByRole('button', { name: /^세탁소, / })).toBeTruthy();
  };
  // The day chosen on the home is still the chosen one: it is the same home, not a second one on top.
  await fireEvent.press(await screen.findByRole('button', { name: dayCellLabel(picked, today, undefined) }));
  await fireEvent.press(screen.getByRole('button', { name: '만료일 관리' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines'));
  await fireEvent.press(await screen.findByRole('button', { name: '달력으로 보기' }));
  await waitFor(() => expect(screen).toHavePathname('/'));
  expect(screen.getByRole('button', { name: dayCellLabel(picked, today, undefined) }).props.accessibilityState.selected).toBe(true);
  expect(router.canDismiss()).toBe(false);
  await fireEvent.press(screen.getByRole('button', { name: '오늘' }));

  await act(async () => { router.navigate('/family'); });
  await waitFor(() => expect(screen).toHavePathname('/family'));
  await act(async () => { router.push('/deadlines?category=BIRTHDAY'); });
  await waitFor(() => expect(screen).toHavePathname('/deadlines'));
  await toCalendar();
  expect(router.canDismiss()).toBe(false);
  await screen.unmount();

  await renderRouter(routes, { initialUrl: '/deadlines', wrapper: Providers });
  await toCalendar();
});

test('S23-F a birthday opens from the upcoming dates and the schedule already called one, and the chosen day starts its form', async () => {
  jest.mocked(listUpcoming).mockResolvedValue({ entries: [{
    kind: 'DEADLINE', date: addDays(today, 7), deadline: {
      deadline_id: 'b1', category: 'BIRTHDAY', title: '엄마 생일', expires_on: addDays(today, 7), status: 'DUE_SOON', days_left: 7,
      target_member_id: 'other-synthetic-account', assignee_id: null, visibility: 'SELECTED', owner_id: 'synthetic-account', can_edit: true,
      reminder_to: null, round: 1, version: 1, updated_at: '2026-12-11T00:00:00Z', sort_key: addDays(today, 7), total_count: 1, due_count: 0,
    },
  }], failed: [] });
  jest.mocked(listCalendarEvents).mockResolvedValue([
    { ...event('DEADLINE', 'b1', '엄마 생일'), category: 'BIRTHDAY', visibility: 'SELECTED' }, event('DEADLINE', 'd1', '자동차 보험'),
  ]);
  await renderRouter(routes, { initialUrl: '/', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: /^엄마 생일, 생일 · .* · D-7 · 곧 생일 · 선택한 가족만$/ }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/b1'));
  expect(screen).toHaveSearchParams({ id: 'b1', category: 'BIRTHDAY' });
  await backTo('/');

  await fireEvent.press(await screen.findByRole('button', { name: '엄마 생일, 생일 · 오늘 생일 · 선택한 가족만' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/b1'));
  expect(screen).toHaveSearchParams({ id: 'b1', category: 'BIRTHDAY' });
  await backTo('/');
  // An expiry opens without the hint.
  await fireEvent.press(await screen.findByRole('button', { name: /^자동차 보험, 만료 · / }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/d1'));
  expect(screen).toHaveSearchParams({ id: 'd1' });
  await backTo('/');

  await fireEvent.press(await screen.findByRole('button', { name: dayCellLabel(picked, today, undefined) }));
  await fireEvent.press(screen.getByRole('button', { name: `${pickedWord} 생일 등록` }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/new'));
  expect(screen).toHaveSearchParams({ category: 'BIRTHDAY', expires: picked });
  expect(await screen.findByRole('header', { name: '가족 생일 등록' })).toBeTruthy();
  expect((await screen.findByLabelText('생일 날짜 (예: 2027-05-03)')).props.value).toBe(picked);
  expect(screen.queryByLabelText('만료일 (예: 2027-03-01)')).toBeNull();
});
