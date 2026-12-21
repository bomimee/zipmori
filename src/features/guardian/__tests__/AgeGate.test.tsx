import type { PropsWithChildren } from 'react';
import type { Session } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { usePathname } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAuth } from '@/features/auth/AuthProvider';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { AgeGate, type AgeApi } from '../AgeGate';
import type { AgeAnswer } from '../guardian';

// S18-L: the age question after sign-up, and the wait for a guardian's 아이 초대.
jest.setTimeout(30_000);
let mockMade = 0;
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => `request-${++mockMade}`) }));
jest.mock('expo-router', () => ({ usePathname: jest.fn() }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/household/HouseholdProvider', () => ({ useHousehold: jest.fn() }));
jest.mock('@/features/notifications/devicePush', () => ({ releaseDevicePush: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

type FakeApi = { [K in keyof AgeApi]: jest.Mock };
const refresh = jest.fn();
const signedIn = (metadata: Record<string, unknown> = { zipmori_terms_agreed_at: '2026-12-21T00:00:00Z' }) =>
  ({ user: { id: 'me', app_metadata: { provider: 'email' }, user_metadata: metadata } }) as unknown as Session;
const answer = (age_group: AgeAnswer['age_group'], guardian_consented_at: string | null = null): AgeAnswer => ({ age_group, guardian_consented_at });

function Viewport({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>{children}</SafeAreaProvider>;
}
async function show(session: Session | null, first: AgeAnswer | null | Error, path = '/home') {
  const api: FakeApi = {
    get: first instanceof Error ? jest.fn().mockRejectedValue(first) : jest.fn().mockResolvedValue(first),
    set: jest.fn(),
    join: jest.fn(),
    signOut: jest.fn().mockResolvedValue({ pushReleased: true }),
  };
  jest.mocked(usePathname).mockReturnValue(path);
  jest.mocked(useAuth).mockReturnValue({ session, loading: false, configured: true, refresh: jest.fn() });
  await render(<Viewport><AgeGate api={api as unknown as AgeApi} /></Viewport>);
  return api;
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useHousehold).mockReturnValue({ refresh, revision: 1 } as never);
  refresh.mockResolvedValue(true);
});

test('nothing shows when signed out, before the sign-up agreements, once open, without S18-L, or when the check fails', async () => {
  const out = await show(null, answer(null));
  expect(out.get).not.toHaveBeenCalled();
  const social = await show({ user: { id: 'me', app_metadata: { provider: 'kakao' }, user_metadata: {} } } as unknown as Session, answer(null));
  expect(social.get).not.toHaveBeenCalled();
  for (const first of [answer('AT_LEAST_14'), answer('UNDER_14', '2026-12-21T03:00:00Z'), null, new Error('Network request failed')]) {
    const api = await show(signedIn(), first);
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('나이 확인')).toBeNull();
    expect(screen.queryByText('보호자 동의가 필요해요')).toBeNull();
  }
});

test('the question is answered once, after choosing; under 14, once confirmed, leads to the wait', async () => {
  const api = await show(signedIn(), answer(null), '/invite');
  expect(await screen.findByText('나이 확인')).toBeTruthy();
  expect(screen.getByText('한 번 정하면 바꿀 수 없어요. 정확하게 골라 주세요.')).toBeTruthy();
  expect(screen.getByText('만 14세 미만이면 답한 뒤 7일 안에 보호자 동의를 받아야 해요. 그때까지 동의가 없으면 계정과 기록이 지워져요.')).toBeTruthy();
  await press('확인');
  expect(await screen.findByText('만 14세 이상인지 미만인지 골라 주세요.')).toBeTruthy();
  expect(api.set).not.toHaveBeenCalled();

  api.set.mockRejectedValueOnce({ code: 'PT409', message: 'AGE_GROUP_FIXED' }).mockResolvedValueOnce(answer('UNDER_14'));
  await fireEvent.press(screen.getByRole('radio', { name: '만 14세 미만' }));
  expect(screen.getByRole('radio', { name: '만 14세 미만' })).toBeChecked();
  await press('확인');
  expect(await screen.findByRole('header', { name: '만 14세 미만이 맞나요?' })).toBeTruthy();
  expect(screen.getByText('만 14세 미만이면 보호자(법정대리인)가 동의해야 집모리를 쓸 수 있어요. 7일 안에 동의가 없으면 계정과 기록이 지워지고, 이 답은 나중에 바꿀 수 없어요.')).toBeTruthy();
  expect(api.set).not.toHaveBeenCalled();
  await press('네, 만 14세 미만이에요');
  expect(await screen.findByText('나이는 이미 정해져 있어 바꿀 수 없어요. 잘못 골랐다면 운영자에게 문의해 주세요.')).toBeTruthy();
  jest.mocked(usePathname).mockReturnValue('/home');
  await press('네, 만 14세 미만이에요');
  expect(api.set).toHaveBeenCalledTimes(2);
  expect(api.set).toHaveBeenLastCalledWith('UNDER_14');
  expect(await screen.findByText('보호자 동의가 필요해요')).toBeTruthy();
});

test('an answer of 14 or over opens the app without the extra question', async () => {
  const api = await show(signedIn(), answer(null));
  api.set.mockResolvedValueOnce(answer('AT_LEAST_14'));
  await fireEvent.press(await screen.findByRole('radio', { name: '만 14세 이상' }));
  await press('확인');
  await waitFor(() => expect(screen.queryByText('나이 확인')).toBeNull());
  expect(api.set).toHaveBeenCalledTimes(1);
  expect(api.set).toHaveBeenCalledWith('AT_LEAST_14');
});

test('choosing again from the under-14 question saves nothing and clears the choice', async () => {
  const api = await show(signedIn(), answer(null));
  api.set.mockResolvedValueOnce(answer('AT_LEAST_14'));
  await fireEvent.press(await screen.findByRole('radio', { name: '만 14세 미만' }));
  await press('확인');
  expect(await screen.findByText('만 14세 미만이 맞나요?')).toBeTruthy();
  await press('다시 고를게요');
  expect(await screen.findByText('한 번 정하면 바꿀 수 없어요. 정확하게 골라 주세요.')).toBeTruthy();
  expect(screen.queryByText('만 14세 미만이 맞나요?')).toBeNull();
  expect(screen.getByRole('radio', { name: '만 14세 미만' })).not.toBeChecked();
  expect(screen.getByRole('radio', { name: '만 14세 이상' })).not.toBeChecked();
  await press('확인');
  expect(await screen.findByText('만 14세 이상인지 미만인지 골라 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '만 14세 이상' }));
  await press('확인');
  await waitFor(() => expect(screen.queryByText('나이 확인')).toBeNull());
  expect(api.set).toHaveBeenCalledTimes(1);
  expect(api.set).toHaveBeenCalledWith('AT_LEAST_14');
});

test('a waiting child joins with the 아이 초대 code, keeps one request per code, and the app opens once consent is there', async () => {
  const api = await show(signedIn(), answer('UNDER_14'));
  expect(await screen.findByText('보호자 동의가 필요해요')).toBeTruthy();
  await press('참여하기');
  expect(await screen.findByText('아이 초대 링크 또는 8자리 코드를 확인해 주세요.')).toBeTruthy();

  await fireEvent.changeText(screen.getByLabelText('아이 초대 링크 또는 코드'), 'abcd-2345');
  api.join.mockRejectedValueOnce(new Error('Network request failed'))
    .mockRejectedValueOnce({ code: 'PT403', message: 'GUARDIAN_CONSENT_REQUIRED' })
    .mockResolvedValueOnce({ household_id: 'home', role: 'MEMBER' });
  await press('참여하기');
  expect(await screen.findByText('참여 결과를 확인하지 못했어요. 네트워크를 확인한 뒤 같은 요청으로 다시 확인해 주세요.')).toBeTruthy();
  await press('참여하기');
  expect(await screen.findByText(/보호자가 만든 아이 초대로만 참여할 수 있어요/)).toBeTruthy();
  // A lost reply is retried with the same request; a final refusal starts a new one.
  expect(api.join.mock.calls[0][0]).toBe('ABCD2345');
  expect(api.join.mock.calls[1]).toEqual(api.join.mock.calls[0]);

  api.get.mockResolvedValue(answer('UNDER_14', '2026-12-21T03:00:00Z'));
  await press('참여하기');
  await waitFor(() => expect(screen.queryByText('보호자 동의가 필요해요')).toBeNull());
  expect(refresh).toHaveBeenCalledWith('home');
  expect(api.join).toHaveBeenCalledTimes(3);
  expect(api.join.mock.calls[2][1]).not.toBe(api.join.mock.calls[1][1]);
});

test('the wait says when the account is deleted without consent, and nothing of it on a server without S18-L-C', async () => {
  await show(signedIn(), { ...answer('UNDER_14'), delete_after: '2026-12-28T03:00:00Z' });
  expect(await screen.findByText('12월 28일 12:00까지 보호자가 동의하지 않으면 계정과 기록이 지워져요.')).toBeTruthy();
  await screen.unmount();
  await show(signedIn(), answer('UNDER_14'));
  expect(await screen.findByText('보호자 동의가 필요해요')).toBeTruthy();
  expect(screen.queryByText(/지워져요/)).toBeNull();
});

test('an invite link stays visible to a waiting child, and the answer is read again when households reload', async () => {
  const api = await show(signedIn(), answer('UNDER_14'), '/invite');
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('보호자 동의가 필요해요')).toBeNull();
  jest.mocked(usePathname).mockReturnValue('/home');
  jest.mocked(useHousehold).mockReturnValue({ refresh, revision: 2 } as never);
  api.get.mockResolvedValue(answer('UNDER_14', '2026-12-21T03:00:00Z'));
  await screen.rerender(<Viewport><AgeGate api={api as unknown as AgeApi} /></Viewport>);
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('보호자 동의가 필요해요')).toBeNull();
});

test('both screens can sign out', async () => {
  const asking = await show(signedIn(), answer(null));
  await screen.findByText('나이 확인');
  await press('로그아웃');
  await waitFor(() => expect(asking.signOut).toHaveBeenCalledTimes(1));
  await screen.unmount();
  const waiting = await show(signedIn(), answer('UNDER_14'));
  await screen.findByText('보호자 동의가 필요해요');
  waiting.signOut.mockRejectedValueOnce(new Error('Network request failed'));
  await press('로그아웃');
  expect(await screen.findByRole('alert')).toBeTruthy();
});
