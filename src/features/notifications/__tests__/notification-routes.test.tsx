import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Home from '../../../../app/(tabs)';
import FridgeRoute from '../../../../app/fridge';
import NotificationsRoute from '../../../../app/notifications';
import NotificationSettingsRoute from '../../../../app/notifications/settings';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { getFridge } from '@/features/fridge/fridge';
import { getHomeSummary, listUpcoming } from '@/features/home/home';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { householdToday } from '@/shared/dates';
import {
  countUnreadNotifications, getNotificationSettings, listNotifications, markNotificationsRead, notificationDetail,
  defaultNotificationSettings, type InboxNotification,
} from '../notifications';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/features/home/home', () => ({ ...jest.requireActual('@/features/home/home'), getHomeSummary: jest.fn(), listUpcoming: jest.fn() }));
jest.mock('@/features/fridge/fridge', () => ({ ...jest.requireActual('@/features/fridge/fridge'), getFridge: jest.fn() }));
jest.mock('../notifications', () => ({
  ...jest.requireActual('../notifications'), countUnreadNotifications: jest.fn(), listNotifications: jest.fn(),
  markNotificationsRead: jest.fn(), getNotificationSettings: jest.fn(),
}));

const today = householdToday();
const done: InboxNotification = {
  id: 3, kind: 'TASK', subject_id: 'o3', due_on: today, days_before: 0, shown_at: '2026-12-11T00:30:00Z', read_at: null, snoozed: false,
  title: '설거지', source_state: 'DONE', due_time: null, activity_kind: null, actor_id: null,
};

beforeEach(() => {
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(getHomeSummary).mockResolvedValue({ today_task_count: 0, overdue_task_count: 0, replace_count: 0, expiry_count: 0 });
  jest.mocked(listUpcoming).mockResolvedValue({ entries: [], failed: [] });
  jest.mocked(countUnreadNotifications).mockResolvedValue(1);
  jest.mocked(listNotifications).mockResolvedValue({ rows: [done], next: null });
  jest.mocked(markNotificationsRead).mockResolvedValue(1);
  jest.mocked(getNotificationSettings).mockResolvedValue({ ...defaultNotificationSettings, version: 0 });
});

function Providers({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <AuthProvider><HouseholdProvider>{children}</HouseholdProvider></AuthProvider>
  </SafeAreaProvider>;
}
const stub = (text: string) => function Stub() { return <Text>{text}</Text>; };
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': TabLayout, '(tabs)/index': Home,
  'notifications/index': NotificationsRoute, 'notifications/settings': NotificationSettingsRoute,
  'tasks/[id]': stub('집안일 상세'), fridge: FridgeRoute, start: stub('시작 화면'), households: stub('가족 공간 선택'),
};

test('HOM001_BTN_Notification opens COM-004; a completed task\'s notification opens its latest detail (TC-019); settings are one step away', async () => {
  await renderRouter(routes, { initialUrl: '/', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '알림함, 안 읽은 알림 1개' }));
  await waitFor(() => expect(screen).toHavePathname('/notifications'));
  expect(listNotifications).toHaveBeenCalledWith({ householdId: 'synthetic-home', filters: { kind: 'ALL', read: 'ALL' }, after: null });
  await fireEvent.press(await screen.findByRole('button', { name: `설거지, ${notificationDetail(done, today)}` }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/o3'));
  expect(markNotificationsRead).toHaveBeenCalledWith('synthetic-home', [3]);
  expect(await screen.findByText('집안일 상세')).toBeTruthy();

  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/notifications'));
  await fireEvent.press(await screen.findByRole('button', { name: '알림 설정' }));
  await waitFor(() => expect(screen).toHavePathname('/notifications/settings'));
  expect(await screen.findByRole('switch', { name: '푸시 알림 받기, 꺼도 알림함에는 남아요' })).toBeTruthy();
});

test('S24-B-B a use-by date opens the fridge of the household over the inbox, and going back leads to the inbox, not to a second home', async () => {
  const milk: InboxNotification = { ...done, id: 5, kind: 'FRIDGE', subject_id: null, title: '우유', source_state: 'OPEN' };
  jest.mocked(listNotifications).mockResolvedValue({ rows: [milk], next: null });
  jest.mocked(getFridge).mockResolvedValue([{ id: 'f1', title: '우유', place: 'FRIDGE', use_by: today, days_left: 0, version: 1, suggested: false, days_kept: 0, bought_on: null }]);
  await renderRouter(routes, { initialUrl: '/', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '알림함, 안 읽은 알림 1개' }));
  // S24-K-A: the home had read it for its own row.
  jest.mocked(getFridge).mockClear();
  await fireEvent.press(await screen.findByRole('button', { name: `우유, ${notificationDetail(milk, today)}` }));
  await waitFor(() => expect(screen).toHavePathname('/fridge'));
  expect(markNotificationsRead).toHaveBeenCalledWith('synthetic-home', [5]);
  expect(await screen.findByRole('header', { name: '냉장고에 있는 것 1개' })).toBeTruthy();
  expect(screen.getByRole('header', { name: '냉장고' })).toBeTruthy();
  expect(jest.mocked(getFridge).mock.calls).toEqual([['synthetic-home']]);
  // Back from another screen it is read again: someone else may have eaten it meanwhile.
  await act(async () => { router.push('/tasks/o3'); });
  jest.mocked(getFridge).mockResolvedValue([]);
  await act(async () => { router.back(); });
  expect(await screen.findByText(/^아직 적은 것이 없어요/)).toBeTruthy();
  expect(jest.mocked(getFridge).mock.calls).toEqual([['synthetic-home'], ['synthetic-home']]);
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/notifications'));
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/'));
  expect(router.canDismiss()).toBe(false);
});
