import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Family from '../../../../app/(tabs)/family';
import AccountSettingsRoute from '../../../../app/settings';
import AvatarRoute from '../../../../app/settings/avatar';
import CalendarColorsRoute from '../../../../app/settings/calendar-colors';
import ProfileRoute from '../../../../app/settings/profile';
import NotificationSettingsRoute from '../../../../app/notifications/settings';
import OpenSourceListRoute from '../../../../app/settings/licenses';
import OpenSourceDetailRoute from '../../../../app/settings/licenses/[id]';
import { licenseFileText, openSourceNotices, readableLicense } from '@/features/legal/openSourceNotices';
import { getInitialSession } from '@/features/auth/auth';
import { getMyAvatar, listMemberAvatars, setMyAvatar } from '@/features/avatar/avatars';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { listHouseholdMembers } from '@/features/household/household';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { MemberNamesProvider } from '@/features/household/MemberNames';
import { getNotificationSettings, defaultNotificationSettings } from '@/features/notifications/notifications';
import { getMyProfile, listMemberProfiles, profilePhotoUrl } from '../profile';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ ...jest.requireActual('@/features/auth/auth'), getInitialSession: jest.fn() }));
jest.mock('@/features/avatar/avatars', () => ({ ...jest.requireActual('@/features/avatar/avatars'), getMyAvatar: jest.fn(), listMemberAvatars: jest.fn(), setMyAvatar: jest.fn() }));
jest.mock('@/features/notifications/devicePush', () => ({
  ...jest.requireActual('@/features/notifications/devicePush'), getDevicePushState: jest.fn().mockResolvedValue('UNSUPPORTED'),
}));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]), listHouseholdMembers: jest.fn(),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/features/notifications/notifications', () => ({ ...jest.requireActual('@/features/notifications/notifications'), getNotificationSettings: jest.fn(), countUnreadNotifications: jest.fn().mockResolvedValue(0) }));
jest.mock('../profile', () => ({ ...jest.requireActual('../profile'), getMyProfile: jest.fn(), listMemberProfiles: jest.fn(), profilePhotoUrl: jest.fn() }));

const me = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: me, email: 'me@example.com', created_at: '2026-11-19T00:00:00Z', user_metadata: {} } } as never);
  jest.mocked(listHouseholdMembers).mockResolvedValue([{ household_id: 'synthetic-home', user_id: me, role: 'ADMIN', joined_at: '2026-11-19T00:00:00Z' }]);
  jest.mocked(listMemberProfiles).mockResolvedValue([{ user_id: me, display_name: '엄마', avatar_path: null }]);
  jest.mocked(getMyProfile).mockResolvedValue({ display_name: '엄마', avatar_path: null, created_at: 'c', updated_at: 'u' });
  jest.mocked(profilePhotoUrl).mockResolvedValue(null);
  jest.mocked(getNotificationSettings).mockResolvedValue({ ...defaultNotificationSettings, version: 0 });
  jest.mocked(getMyAvatar).mockResolvedValue(null);
  jest.mocked(listMemberAvatars).mockResolvedValue([{ user_id: me, avatar_style: null }]);
  jest.mocked(setMyAvatar).mockImplementation(async (style) => style);
});

function Providers({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <AuthProvider><HouseholdProvider><MemberNamesProvider>{children}</MemberNamesProvider></HouseholdProvider></AuthProvider>
  </SafeAreaProvider>;
}
const stub = (text: string) => function Stub() { return <Text>{text}</Text>; };
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': TabLayout, '(tabs)/index': stub('홈'), '(tabs)/family': Family,
  'settings/index': AccountSettingsRoute, 'settings/profile': ProfileRoute, 'settings/avatar': AvatarRoute, 'settings/calendar-colors': CalendarColorsRoute, 'notifications/settings': NotificationSettingsRoute,
  'settings/licenses/index': OpenSourceListRoute, 'settings/licenses/[id]': OpenSourceDetailRoute,
  start: stub('시작 화면'), households: stub('가족 공간 선택'),
};

test('FAM001_BTN_Profile opens SET-001; SET-003 links the profile, notifications and back to the family tab', async () => {
  await renderRouter(routes, { initialUrl: '/family', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '내 프로필' }));
  await waitFor(() => expect(screen).toHavePathname('/settings/profile'));
  expect(await screen.findByDisplayValue('엄마')).toBeTruthy();
  expect(await screen.findByText('역할: 우리 가족 관리자')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '계정 설정' }));
  await waitFor(() => expect(screen).toHavePathname('/settings'));
  expect(await screen.findByText('계정 이메일: me@example.com')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '알림 설정' }));
  await waitFor(() => expect(screen).toHavePathname('/notifications/settings'));
  expect(await screen.findByRole('switch', { name: '푸시 알림 받기, 꺼도 알림함에는 남아요' })).toBeTruthy();

  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/settings'));
  // Back to the existing family tab, not a second copy stacked above the settings.
  await fireEvent.press(await screen.findByRole('button', { name: '가족 설정' }));
  await waitFor(() => expect(screen).toHavePathname('/family'));
  // The settings screens are gone: back now follows the tabs to home instead of returning to /settings.
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/'));
});

test('opened directly, SET-003 shows the account and its family button replaces it with the family tab', async () => {
  jest.mocked(getInitialSession).mockResolvedValueOnce({ user: { id: me, email: 'me@example.com' } } as never);
  await renderRouter(routes, { initialUrl: '/settings', wrapper: Providers });
  expect(await screen.findByText('계정 이메일: me@example.com')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '가족 설정' }));
  await waitFor(() => expect(screen).toHavePathname('/family'));
});

test('without a session the account routes redirect to the start', async () => {
  jest.mocked(getInitialSession).mockResolvedValue(null);
  await renderRouter(routes, { initialUrl: '/settings/profile', wrapper: Providers });
  expect(await screen.findByText('시작 화면')).toBeTruthy();
  expect(getMyProfile).not.toHaveBeenCalled();
});

test('S21-P: SET-003 opens the open-source list, a row opens that package, and back returns to the list', async () => {
  const supabase = openSourceNotices.packages.find((entry) => entry.name === '@supabase/supabase-js')!;
  await renderRouter(routes, { initialUrl: '/settings', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '오픈소스 라이선스' }));
  await waitFor(() => expect(screen).toHavePathname('/settings/licenses'));
  await fireEvent.press(await screen.findByRole('button', { name: `@supabase/supabase-js, ${supabase.version} · MIT` }));
  expect(await screen.findByText(`버전: ${supabase.version}`)).toBeTruthy();
  expect(screen.getByRole('header', { name: '@supabase/supabase-js' })).toBeTruthy();
  expect(screen.getByText(readableLicense(licenseFileText(openSourceNotices, supabase.files[0])))).toBeTruthy();
  expect(licenseFileText(openSourceNotices, supabase.files[0])).toMatch(/^MIT License\n\nCopyright \(c\) 2020 Supabase\n/);
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/settings/licenses'));
});

test('S21-P: the notices need no account, and an unknown package link says so', async () => {
  jest.mocked(getInitialSession).mockResolvedValue(null);
  await renderRouter(routes, { initialUrl: '/settings/licenses/no-such-package@0.0.0', wrapper: Providers });
  expect(await screen.findByText('이 오픈소스 항목을 찾을 수 없어요. 목록에서 다시 골라 주세요.')).toBeTruthy();
  expect(screen.queryByText('시작 화면')).toBeNull();
});

test('S21-B: the profile opens the avatar editor, and saving reads the household faces again', async () => {
  await renderRouter(routes, { initialUrl: '/settings/profile', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '아바타 꾸미기' }));
  await waitFor(() => expect(screen).toHavePathname('/settings/avatar'));
  await fireEvent.press(await screen.findByRole('radio', { name: '꽃' }));
  const reads = jest.mocked(listMemberAvatars).mock.calls.length;
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('저장했어요. 모든 가족 공간에서 이 모습으로 보여요.')).toBeTruthy();
  expect(jest.mocked(setMyAvatar).mock.calls[0][0]).toMatchObject({ accessory: 'flower' });
  await waitFor(() => expect(jest.mocked(listMemberAvatars).mock.calls.length).toBeGreaterThan(reads));
});

test('S24-E: SET-003 opens the colors of the calendar\'s dots, and back returns to the settings', async () => {
  await renderRouter(routes, { initialUrl: '/settings', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '달력 점 색' }));
  await waitFor(() => expect(screen).toHavePathname('/settings/calendar-colors'));
  expect(await screen.findByRole('header', { name: '달력 점 색' })).toBeTruthy();
  expect(screen.getByRole('radio', { name: '벽돌색', checked: true })).toBeTruthy();
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/settings'));
});
