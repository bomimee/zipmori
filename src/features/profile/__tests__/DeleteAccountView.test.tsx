import type { Session } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { clearAuthNotice, pendingAuthNotice } from '@/features/auth/authNotice';
import { SocialAuthError, type SocialProvider } from '@/features/auth/socialAuth';
import { DeleteAccountView, withdrawnNotice, type DeleteAccountApi } from '../DeleteAccountView';

// S18-D: SET003_BTN_Withdraw. The withdrawal calls are fakes; the screen decides what to ask and when.
jest.setTimeout(30_000);
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'request-1') }));
jest.mock('expo-linking', () => ({ createURL: jest.fn(() => 'zipmori://auth-callback') }));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('@/features/notifications/devicePush', () => ({ releaseDevicePush: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ createOAuthClient: jest.fn(), supabase: {} }));

const understood = '위 내용을 확인했고 탈퇴할게요.';
const account = (providers: string[], email: string | undefined = 'me@example.com') =>
  ({ user: { id: 'me', email, app_metadata: { provider: providers[0], providers } } }) as unknown as Session;
type FakeApi = { [K in keyof DeleteAccountApi]: jest.Mock };
const fakeApi = (): FakeApi => ({
  request: jest.fn().mockResolvedValue({ requested_at: '2026-12-14T06:00:00Z', purge_after: '2027-01-13T06:00:00Z' }),
  confirmPassword: jest.fn().mockResolvedValue(undefined),
  confirmSocial: jest.fn().mockResolvedValue('done'),
  signOut: jest.fn().mockResolvedValue(undefined),
});
const onHousehold = jest.fn();
async function show(session: Session, api: FakeApi, { web = false, providers = ['google', 'kakao', 'naver'] }: { web?: boolean; providers?: SocialProvider[] } = {}) {
  await render(<DeleteAccountView session={session} onHousehold={onHousehold} providers={providers} web={web}
    api={api as unknown as DeleteAccountApi} />);
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const agree = () => fireEvent.press(screen.getByRole('checkbox', { name: understood }));
const reauthRequired = { code: '42501', message: 'REAUTH_REQUIRED' };

beforeEach(() => {
  jest.clearAllMocks();
  clearAuthNotice();
});

test('withdrawing needs the confirmation, then requests, leaves the sign-in notice and signs every device out', async () => {
  const api = fakeApi();
  await show(account(['email']), api);
  expect(screen.getByText('탈퇴하면 바로 모든 가족 공간에서 나가요. 혼자 쓰던 가족 공간은 닫혀요.')).toBeTruthy();
  expect(screen.getByText(/가족과 함께 쓴 물건·할 일·완료 기록은 남고, 이름은 '탈퇴한 구성원'으로 보여요/)).toBeTruthy();
  await press('탈퇴하기');
  expect(api.request).not.toHaveBeenCalled();

  await agree();
  await press('탈퇴하기');
  await waitFor(() => expect(api.signOut).toHaveBeenCalledTimes(1));
  expect(api.request).toHaveBeenCalledWith('request-1');
  expect(api.request.mock.invocationCallOrder[0]).toBeLessThan(api.signOut.mock.invocationCallOrder[0]);
  expect(pendingAuthNotice()).toBe(withdrawnNotice);
  expect(withdrawnNotice).toBe('탈퇴를 요청했어요. 30일 안에 다시 로그인하면 계정을 복구할 수 있어요.');
});

test('without a recent sign-in the password is asked again, and the same request is sent once it matches', async () => {
  const api = fakeApi();
  api.request.mockRejectedValueOnce(reauthRequired);
  await show(account(['email', 'google']), api);
  await agree();
  await press('탈퇴하기');
  expect(await screen.findByText('본인 확인이 필요해요. 다시 로그인해 확인해 주세요.')).toBeTruthy();
  expect(screen.getByText('본인 확인')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '탈퇴하기' })).toBeNull();
  // Both ways this account can sign in are offered.
  expect(screen.getByRole('button', { name: 'Google로 다시 로그인하고 탈퇴하기' })).toBeTruthy();

  await press('확인하고 탈퇴하기');
  expect(await screen.findByText('비밀번호를 입력해 주세요.')).toBeTruthy();
  api.confirmPassword.mockRejectedValueOnce(new Error('Invalid login credentials'));
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'wrong-pass');
  await press('확인하고 탈퇴하기');
  expect(await screen.findByText('비밀번호가 맞지 않아요.')).toBeTruthy();
  expect(api.request).toHaveBeenCalledTimes(1);

  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'right-pass');
  await press('확인하고 탈퇴하기');
  await waitFor(() => expect(api.signOut).toHaveBeenCalledTimes(1));
  expect(api.confirmPassword).toHaveBeenLastCalledWith('me@example.com', 'right-pass', 'me');
  expect(api.request.mock.calls).toEqual([['request-1'], ['request-1']]);
});

test('an account with only social logins signs in again with them on a phone; the web explains instead', async () => {
  const api = fakeApi();
  api.request.mockRejectedValueOnce(reauthRequired);
  await show(account(['kakao', 'custom:naver'], undefined), api, { providers: ['google', 'kakao'] });
  await agree();
  await press('탈퇴하기');
  await screen.findByText('본인 확인');
  // Naver is not switched on in this build, and there is no password to type.
  expect(screen.queryByLabelText('비밀번호')).toBeNull();
  expect(screen.queryByRole('button', { name: '네이버로 다시 로그인하고 탈퇴하기' })).toBeNull();

  api.confirmSocial.mockResolvedValueOnce('cancelled');
  await press('카카오로 다시 로그인하고 탈퇴하기');
  expect(await screen.findByText('카카오 확인을 취소했어요.')).toBeTruthy();
  api.confirmSocial.mockRejectedValueOnce(new SocialAuthError('other_account'));
  await press('카카오로 다시 로그인하고 탈퇴하기');
  expect(await screen.findByText('다른 계정으로 확인됐어요. 탈퇴하려는 계정으로 다시 확인해 주세요.')).toBeTruthy();
  expect(api.request).toHaveBeenCalledTimes(1);

  await press('카카오로 다시 로그인하고 탈퇴하기');
  await waitFor(() => expect(api.signOut).toHaveBeenCalledTimes(1));
  expect(api.confirmSocial).toHaveBeenLastCalledWith('kakao', 'me');
  expect(api.request).toHaveBeenCalledTimes(2);

  const web = fakeApi();
  web.request.mockRejectedValueOnce(reauthRequired);
  await show(account(['kakao']), web, { web: true });
  await agree();
  await press('탈퇴하기');
  expect(await screen.findByText('웹에서는 여기서 다시 로그인할 수 없어요. 로그아웃한 뒤 다시 로그인하고 10분 안에 탈퇴해 주세요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '카카오로 다시 로그인하고 탈퇴하기' })).toBeNull();
});

test('the admin of a household with others is sent to hand it over first, and stays signed in', async () => {
  const api = fakeApi();
  api.request.mockRejectedValueOnce({ code: '22023', message: 'TRANSFER_ADMIN_FIRST', details: '우리 집' });
  await show(account(['email']), api);
  await agree();
  await press('탈퇴하기');
  expect(await screen.findByText('관리자인 가족 공간에 다른 구성원이 있어요. 먼저 관리자를 넘겨 주세요. (우리 집)')).toBeTruthy();
  expect(screen.queryByText('본인 확인')).toBeNull();
  await press('가족 설정에서 관리자 넘기기');
  expect(onHousehold).toHaveBeenCalledTimes(1);
  expect(api.signOut).not.toHaveBeenCalled();
  expect(pendingAuthNotice()).toBeUndefined();
});

test('a request that went through but could not sign out says so', async () => {
  const api = fakeApi();
  api.signOut.mockRejectedValueOnce(new Error('Network request failed'));
  await show(account(['email']), api);
  await agree();
  await press('탈퇴하기');
  expect(await screen.findByText('탈퇴는 요청했지만 이 기기에서 로그아웃하지 못했어요. 네트워크를 확인하고 계정 설정에서 로그아웃해 주세요.')).toBeTruthy();
});
