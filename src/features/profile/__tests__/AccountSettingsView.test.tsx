import type { ComponentProps } from 'react';
import type { Session } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { openBrowserAsync } from 'expo-web-browser';
import { sendPasswordReset, signOutOfDevice } from '@/features/auth/auth';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { AccountSettingsView } from '../AccountSettingsView';

// Real Reusables components; the auth calls and the household context are replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ ...jest.requireActual('@/features/auth/auth'), sendPasswordReset: jest.fn(), signOutOfDevice: jest.fn() }));
jest.mock('@/features/household/HouseholdProvider', () => ({ useHousehold: jest.fn() }));
jest.mock('@/features/notifications/devicePush', () => ({ releaseDevicePush: jest.fn() }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));

const session = { user: { id: 'me', email: 'me@example.com' } } as unknown as Session;
const links = { terms: 'https://zipmori.example/terms', privacy: 'https://zipmori.example/privacy' };
type Props = ComponentProps<typeof AccountSettingsView>;

async function show(extra: Partial<Props> = {}) {
  const props = {
    session, onProfile: jest.fn(), onNotifications: jest.fn(), onCalendarColors: jest.fn(), onHousehold: jest.fn(), openUrl: jest.fn().mockResolvedValue(true),
    links, appVersion: '1.2.3', ...extra,
  };
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <AccountSettingsView {...props} />
  </SafeAreaProvider>);
  return props;
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(useHousehold).mockReturnValue({ selected: { id: 'home', name: '우리 가족', version: 1 } } as never);
  jest.mocked(sendPasswordReset).mockResolvedValue({ data: {}, error: null } as never);
  jest.mocked(signOutOfDevice).mockResolvedValue({ pushReleased: true });
});

test('SET-003 shows the account, household and app version and opens the other settings', async () => {
  const props = await show();
  expect(screen.getByText('계정 이메일: me@example.com')).toBeTruthy();
  expect(screen.getByText('가족 공간: 우리 가족')).toBeTruthy();
  expect(screen.getByText('앱 버전: 1.2.3')).toBeTruthy();
  await press('프로필');
  await press('알림 설정');
  await press('달력 점 색');
  await press('가족 설정');
  expect(props.onProfile).toHaveBeenCalledTimes(1);
  expect(props.onNotifications).toHaveBeenCalledTimes(1);
  expect(props.onCalendarColors).toHaveBeenCalledTimes(1);
  expect(props.onHousehold).toHaveBeenCalledTimes(1);
  // Withdrawal waits for D-08 and appears only when a flow is given.
  expect(screen.queryByRole('button', { name: '탈퇴' })).toBeNull();
});

test('SET003_BTN_ChangePassword asks first, then sends the reset mail to this account only', async () => {
  await show();
  await press('비밀번호 변경');
  expect(screen.getByText(/me@example.com로 비밀번호 재설정 메일을 보낼까요?/)).toBeTruthy();
  await press('취소');
  expect(sendPasswordReset).not.toHaveBeenCalled();
  await press('비밀번호 변경');
  await press('재설정 메일 보내기');
  expect(await screen.findByText('비밀번호 재설정 메일을 보냈어요. 메일의 링크에서 새 비밀번호를 정해 주세요.')).toBeTruthy();
  expect(sendPasswordReset).toHaveBeenCalledWith('me@example.com');
  expect(screen.getByRole('button', { name: '비밀번호 변경' })).toBeTruthy();
});

test('a reset mail that could not be sent says why and keeps the question open', async () => {
  jest.mocked(sendPasswordReset).mockResolvedValue({ data: null, error: new Error('Network request failed') } as never);
  await show();
  await press('비밀번호 변경');
  await press('재설정 메일 보내기');
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByRole('button', { name: '재설정 메일 보내기' })).toBeTruthy();
});

test('an account without an email cannot ask for a reset', async () => {
  await show({ session: { user: { id: 'me' } } as unknown as Session });
  expect(screen.getByText('계정 이메일: 없음')).toBeTruthy();
  expect(screen.getByRole('button', { name: '비밀번호 변경' })).toBeDisabled();
});

test('SET003 terms and privacy open their pages; missing or failing pages say so', async () => {
  const props = await show();
  await press('이용약관');
  await press('개인정보 처리방침');
  expect(props.openUrl).toHaveBeenNthCalledWith(1, links.terms);
  expect(props.openUrl).toHaveBeenNthCalledWith(2, links.privacy);

  jest.mocked(props.openUrl).mockRejectedValueOnce(new Error('no browser'));
  await press('이용약관');
  expect(await screen.findByText('이용약관 문서를 열지 못했어요. 잠시 후 다시 시도해 주세요.')).toBeTruthy();
});

test('without another opener, policy pages open in the in-app browser (웹뷰)', async () => {
  jest.mocked(openBrowserAsync).mockResolvedValue({ type: 'dismiss' } as never);
  await show({ openUrl: undefined });
  await press('개인정보 처리방침');
  expect(openBrowserAsync).toHaveBeenCalledWith(links.privacy);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('policy pages not set at build time are not opened', async () => {
  const props = await show({ links: { terms: null, privacy: null } });
  await press('개인정보 처리방침');
  expect(await screen.findByText('개인정보 처리방침 문서가 아직 준비되지 않았어요.')).toBeTruthy();
  expect(props.openUrl).not.toHaveBeenCalled();
});

test('SET003_BTN_Logout asks first and signs out this device only', async () => {
  await show();
  await press('로그아웃');
  expect(screen.getByText(/이 기기에서 로그아웃할까요?/)).toBeTruthy();
  expect(signOutOfDevice).not.toHaveBeenCalled();
  await press('취소');
  await press('로그아웃');
  await press('로그아웃');
  await waitFor(() => expect(signOutOfDevice).toHaveBeenCalledTimes(1));

  jest.mocked(signOutOfDevice).mockRejectedValueOnce(new Error('Network request failed'));
  await press('로그아웃');
  expect(await screen.findByRole('alert')).toBeTruthy();
});

test('the withdrawal entry appears when its flow is given', async () => {
  const onWithdraw = jest.fn();
  await show({ onWithdraw });
  await press('탈퇴');
  expect(onWithdraw).toHaveBeenCalledTimes(1);
});

test('S21-P the open-source notices sit with the terms and open when given, clearing an earlier message', async () => {
  await show({ links: { terms: null, privacy: null } });
  expect(screen.queryByRole('button', { name: '오픈소스 라이선스' })).toBeNull();
  await screen.unmount();
  const onOpenSource = jest.fn();
  await show({ onOpenSource, links: { terms: null, privacy: null } });
  await press('이용약관');
  expect(await screen.findByText('이용약관 문서가 아직 준비되지 않았어요.')).toBeTruthy();
  await press('오픈소스 라이선스');
  expect(onOpenSource).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByText('이용약관 문서가 아직 준비되지 않았어요.')).toBeNull());
});
