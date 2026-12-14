import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Home from '../../../../app/(tabs)';
import Family from '../../../../app/(tabs)/family';
import SearchRoute from '../../../../app/search';
import ActivityRoute from '../../../../app/activity';
import DeadlineDetailRoute from '../../../../app/deadlines/[id]';
import { activityDetail, listFamilyActivity, type Activity } from '@/features/activity/activity';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { getDeadline } from '@/features/deadlines/deadlines';
import { getHomeSummary, listHomeTasks, listUpcoming } from '@/features/home/home';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { householdToday } from '@/shared/dates';
import { listRecentSearches, searchHousehold, type SearchResult } from '../search';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
  listHouseholdMembers: jest.fn().mockResolvedValue([{ household_id: 'synthetic-home', user_id: 'synthetic-account', role: 'ADMIN', joined_at: '2026-01-01T00:00:00Z' }]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/features/home/home', () => ({ ...jest.requireActual('@/features/home/home'), getHomeSummary: jest.fn(), listHomeTasks: jest.fn(), listUpcoming: jest.fn() }));
jest.mock('../search', () => ({ ...jest.requireActual('../search'), searchHousehold: jest.fn(), listRecentSearches: jest.fn() }));
jest.mock('@/features/activity/activity', () => ({ ...jest.requireActual('@/features/activity/activity'), listFamilyActivity: jest.fn() }));
jest.mock('@/features/deadlines/deadlines', () => ({
  ...jest.requireActual('@/features/deadlines/deadlines'), getDeadline: jest.fn(), listDeadlineRenewals: jest.fn(async () => []),
  listDeadlineTasks: jest.fn(async () => []),
}));

const today = householdToday();
const found = (kind: SearchResult['kind'], id: string, title: string): SearchResult => ({
  kind, id, title, place_path: kind === 'ITEM' ? [{ id: 'l', name: '거실' }] : [], category: kind === 'ITEM' ? 'APPLIANCE' : kind === 'LOCATION' ? 'ROOM' : kind === 'DEADLINE' ? 'CAR' : null,
  event_date: kind === 'TASK' || kind === 'DEADLINE' ? today : null, status: kind === 'TASK' ? 'READY' : kind === 'DEADLINE' ? 'DUE_SOON' : null,
  late: false, visibility: kind === 'DEADLINE' ? 'SELECTED' : null, kind_count: 1,
});
const results = [found('ITEM', 'i1', '공구 상자'), found('LOCATION', 'l1', '공구 창고'), found('TASK', 'o1', '공구 정리'), found('DEADLINE', 'd1', '공구 보증')];
const done = (n: number, extra: Partial<Activity>): Activity => ({
  kind: 'ITEM', action: 'CREATED', actor_id: 'synthetic-account', occurred_at: `2026-12-11T0${n}:00:00+00:00`, target_id: `t${n}`, title: `기록 ${n}`,
  item_name: null, detail: null, source_deleted: false, cursor_key: `K${n}`, total_count: 2, ...extra,
});
const activities = [done(2, { kind: 'CONSUMABLE', action: 'REPLACED', target_id: 'c1', title: '필터' }), done(1, { title: '버린 의자', source_deleted: true })];

beforeEach(() => {
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(getHomeSummary).mockResolvedValue({ today_task_count: 0, overdue_task_count: 0, replace_count: 0, expiry_count: 0 });
  jest.mocked(listHomeTasks).mockResolvedValue([]);
  jest.mocked(listUpcoming).mockResolvedValue({ entries: [], failed: [] });
  jest.mocked(listRecentSearches).mockResolvedValue([]);
  jest.mocked(searchHousehold).mockResolvedValue(results);
  jest.mocked(listFamilyActivity).mockResolvedValue({ rows: activities, next: null });
  // The deadline was found, then its owner made it PRIVATE: the detail no longer reads it.
  jest.mocked(getDeadline).mockRejectedValue({ code: 'PT404', message: 'NOT_FOUND' });
});

function Providers({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <AuthProvider><HouseholdProvider>{children}</HouseholdProvider></AuthProvider>
  </SafeAreaProvider>;
}
const stub = (text: string) => function Stub() { return <Text>{text}</Text>; };
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': TabLayout, '(tabs)/index': Home, '(tabs)/family': Family,
  search: SearchRoute, activity: ActivityRoute, 'deadlines/[id]': DeadlineDetailRoute,
  'items/[id]': stub('물건 상세'), 'locations/[id]': stub('장소 상세'), 'tasks/[id]': stub('할 일 상세'), 'consumables/[id]': stub('소모품 상세'),
  start: stub('시작 화면'), households: stub('가족 공간 선택'),
};
async function backTo(pathname: string) {
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname(pathname));
}

test('HOM001_BTN_Search opens COM-003; each kind of result opens its own detail, which checks access again', async () => {
  await renderRouter(routes, { initialUrl: '/', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '물건·장소·할 일·만료일 검색' }));
  await waitFor(() => expect(screen).toHavePathname('/search'));
  await fireEvent.changeText(await screen.findByLabelText('검색어'), '공구');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  for (const [title, pathname] of [['공구 상자', '/items/i1'], ['공구 창고', '/locations/l1'], ['공구 정리', '/tasks/o1']]) {
    await fireEvent.press(await screen.findByRole('button', { name: new RegExp(`^${title}, `) }));
    await waitFor(() => expect(screen).toHavePathname(pathname));
    await backTo('/search');
  }
  await fireEvent.press(await screen.findByRole('button', { name: /^공구 보증, / }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/d1'));
  expect(await screen.findByText('만료일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.')).toBeTruthy();
});

test('the family tab opens FAM-003; an activity opens its source, a deleted one does not', async () => {
  await renderRouter(routes, { initialUrl: '/family', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '가족 활동 보기' }));
  await waitFor(() => expect(screen).toHavePathname('/activity'));
  const label = (row: Activity) => `${row.title}, ${activityDetail(row, 'synthetic-account', today)}`;
  await fireEvent.press(await screen.findByRole('button', { name: label(activities[1]) }));
  expect(screen).toHavePathname('/activity');
  await fireEvent.press(screen.getByRole('button', { name: label(activities[0]) }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/c1'));
  expect(listFamilyActivity).toHaveBeenCalledTimes(1);
  await backTo('/activity');
  await waitFor(() => expect(listFamilyActivity).toHaveBeenCalledTimes(2), { timeout: 5000 });
});

test('FAM001_EVT_SelectMember: a member row opens FAM-003 filtered to that member', async () => {
  await renderRouter(routes, { initialUrl: '/family', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '내 활동 보기' }));
  await waitFor(() => expect(screen).toHavePathname('/activity'));
  expect(screen).toHaveSearchParams({ member: 'synthetic-account' });
  await waitFor(() => expect(jest.mocked(listFamilyActivity).mock.lastCall?.[0].filters.member).toBe('synthetic-account'));
  expect(listFamilyActivity).toHaveBeenCalledTimes(1);
});
