import type { PropsWithChildren } from 'react';
import type { Session } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { supabase } from '@/lib/supabase';
import { signOutOfDevice } from '../auth';
import { useAuth } from '../AuthProvider';
import { SignupConsentGate } from '../SignupConsentGate';

// S18-C: an account made by a social login gives the nickname and the two agreements before anything else.
jest.setTimeout(30_000);
jest.mock('../AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../auth', () => ({ ...jest.requireActual('../auth'), signOutOfDevice: jest.fn() }));
jest.mock('@/features/notifications/devicePush', () => ({ releaseDevicePush: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn(), auth: { updateUser: jest.fn() } } }));

const rpc = supabase!.rpc as jest.Mock;
const updateUser = supabase!.auth.updateUser as jest.Mock;
const account = (provider: string, metadata: Record<string, unknown> = {}) => ({
  session: { user: { id: `user-${provider}`, app_metadata: { provider }, user_metadata: metadata } } as unknown as Session,
});

function Viewport({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>{children}</SafeAreaProvider>;
}
async function show(value: { session: Session | null }) {
  jest.mocked(useAuth).mockReturnValue({ loading: false, configured: true, refresh: jest.fn(), ...value });
  await render(<Viewport><SignupConsentGate /></Viewport>);
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  jest.resetAllMocks();
  rpc.mockResolvedValue({ data: [{ display_name: '모리', avatar_path: null, created_at: '', updated_at: '' }], error: null });
  updateUser.mockResolvedValue({ data: { user: {} }, error: null });
  jest.mocked(signOutOfDevice).mockResolvedValue({ pushReleased: true });
});

test('nothing shows when signed out, for an email account, or once the agreements are recorded', async () => {
  await show({ session: null });
  expect(screen.queryByText('가입 마무리')).toBeNull();
  await show(account('email'));
  expect(screen.queryByText('가입 마무리')).toBeNull();
  await show(account('google', { zipmori_terms_agreed_at: '2026-12-14T00:00:00Z' }));
  expect(screen.queryByText('가입 마무리')).toBeNull();
});

test('a new social account starts from the provider name and must agree to both before anything is saved', async () => {
  await show(account('custom:naver', { name: '네이버 모리' }));
  expect(screen.getByText('가입 마무리')).toBeTruthy();
  expect(screen.getByLabelText('닉네임')).toHaveProp('value', '네이버 모리');
  // S18-G: what the agreement covers, for an account the provider made (no password).
  expect(screen.getByRole('header', { name: '개인정보 수집·이용 안내' })).toBeTruthy();
  expect(screen.getByText(/^항목\s+로그인 제공자의 회원 식별자/)).toBeTruthy();
  expect(screen.queryByText(/비밀번호/)).toBeNull();

  await fireEvent.changeText(screen.getByLabelText('닉네임'), '   ');
  await press('시작하기');
  expect(await screen.findByText('닉네임을 입력해 주세요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('닉네임'), ' 모리 ');
  await fireEvent.press(screen.getByRole('checkbox', { name: '서비스 이용약관에 동의해요. (필수)' }));
  await press('시작하기');
  expect(await screen.findByText('이용약관과 개인정보 수집·이용에 모두 동의해 주세요.')).toBeTruthy();
  expect(screen.queryByText('닉네임을 입력해 주세요.')).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
  expect(updateUser).not.toHaveBeenCalled();
});

test('starting saves the nickname first and then the agreement time', async () => {
  await show(account('kakao', { nickname: '카카오' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '서비스 이용약관에 동의해요. (필수)' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '개인정보 수집·이용에 동의해요. (필수)' }));
  await press('시작하기');
  await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ data: { zipmori_terms_agreed_at: expect.any(String) } }));
  expect(rpc).toHaveBeenCalledWith('update_my_profile', { p_display_name: '카카오' });
  expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(updateUser.mock.invocationCallOrder[0]);
  expect(Number.isNaN(Date.parse(updateUser.mock.calls[0][0].data.zipmori_terms_agreed_at))).toBe(false);
});

test('a failure in either step says which, and nothing else happens', async () => {
  await show(account('google', { name: '구글' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '서비스 이용약관에 동의해요. (필수)' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '개인정보 수집·이용에 동의해요. (필수)' }));
  rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'VALIDATION_ERROR' } });
  await press('시작하기');
  expect(await screen.findByText('입력한 값을 다시 확인해 주세요.')).toBeTruthy();
  expect(updateUser).not.toHaveBeenCalled();

  updateUser.mockResolvedValueOnce({ data: { user: null }, error: new Error('Network request failed') });
  await press('시작하기');
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
});

test('not agreeing signs this device out instead', async () => {
  await show(account('google'));
  await press('다른 계정으로 로그인');
  await waitFor(() => expect(signOutOfDevice).toHaveBeenCalledTimes(1));
  expect(rpc).not.toHaveBeenCalled();
});

// S18-I: one check sets or clears both agreements, and follows them when they are changed one by one.
test('agreeing to all checks both agreements, clears them together, and follows the separate checks', async () => {
  await show(account('naver'));
  const box = (name: string) => screen.getByRole('checkbox', { name });
  const all = '이용약관과 개인정보 수집·이용에 모두 동의해요.';
  const states = () => [all, '서비스 이용약관에 동의해요. (필수)', '개인정보 수집·이용에 동의해요. (필수)'].map((name) => box(name).props.accessibilityState.checked);
  expect(states()).toEqual([false, false, false]);
  await fireEvent.press(box(all));
  expect(states()).toEqual([true, true, true]);
  await fireEvent.press(box('개인정보 수집·이용에 동의해요. (필수)'));
  expect(states()).toEqual([false, true, false]);
  await fireEvent.press(box(all));
  expect(states()).toEqual([true, true, true]);
  await fireEvent.press(box(all));
  expect(states()).toEqual([false, false, false]);
  await fireEvent.press(box('서비스 이용약관에 동의해요. (필수)'));
  await fireEvent.press(box('개인정보 수집·이용에 동의해요. (필수)'));
  expect(states()).toEqual([true, true, true]);
  await fireEvent.press(box(all));
  await fireEvent.press(box(all));
  await fireEvent.changeText(screen.getByLabelText('닉네임'), '네이버');
  await press('시작하기');
  await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ data: { zipmori_terms_agreed_at: expect.any(String) } }));
});
