import type { Session } from '@supabase/supabase-js';
import { Text } from 'react-native';
import * as Linking from 'expo-linking';
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, testRouter, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { PropsWithChildren } from 'react';
import ResetPasswordRoute from '../../../../app/reset-password';
import EntryRoute from '../../../../app/index';
import { AuthProvider } from '../AuthProvider';
import { supabase, updateRecoveryPassword } from '@/lib/supabase';
import { requestRecoveryPassword } from '../passwordApi';

jest.setTimeout(30_000);
jest.mock('expo-linking', () => ({ ...jest.requireActual('expo-linking'), useURL: jest.fn(() => null), createURL: jest.fn(), getInitialURL: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ updateRecoveryPassword: jest.fn(), supabase: { auth: {
  getSession: jest.fn(), getUser: jest.fn(), onAuthStateChange: jest.fn(),
  signInWithPassword: jest.fn(), signOut: jest.fn(), setSession: jest.fn(), exchangeCodeForSession: jest.fn(), updateUser: jest.fn(), resetPasswordForEmail: jest.fn(),
} } }));
jest.mock('@/features/household/HouseholdProvider', () => ({ useHousehold: () => ({ status: 'ready', selected: null, error: '', refresh: jest.fn() }) }));

const recovered = { user: { id: 'recovered-account' }, access_token: 'synthetic-access' } as Session;
let current: Session | null;
let authChanged: (event: 'SIGNED_IN' | 'SIGNED_OUT', session: Session | null) => void;

function Root() { return <AuthProvider><Stack screenOptions={{ headerShown: false }} /></AuthProvider>; }
function Viewport({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>{children}</SafeAreaProvider>;
}
async function open(url = '/reset-password?type=recovery&access_token=synthetic-access&refresh_token=synthetic-refresh') {
  return renderRouter({ _layout: Root, 'reset-password': ResetPasswordRoute, start: EntryRoute, households: () => <Text>인증 후 진입</Text> }, { initialUrl: url, wrapper: Viewport });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
async function input(password = 'new-example-password', confirmation = password) {
  await fireEvent.changeText(await screen.findByLabelText('새 비밀번호'), password);
  await fireEvent.changeText(screen.getByLabelText('새 비밀번호 확인'), confirmation);
}

beforeEach(() => {
  jest.resetAllMocks();
  current = null;
  jest.mocked(Linking.useURL).mockReturnValue(null);
  jest.mocked(Linking.createURL).mockReturnValue('zipmori://reset-password');
  jest.mocked(Linking.getInitialURL).mockResolvedValue(null);
  jest.mocked(supabase!.auth.getSession).mockImplementation(async () => current ? ({ data: { session: current }, error: null }) : ({ data: { session: null }, error: null }));
  jest.mocked(supabase!.auth.getUser).mockImplementation(async () => ({ data: { user: current?.user ?? null }, error: null } as never));
  jest.mocked(supabase!.auth.onAuthStateChange).mockImplementation((callback) => {
    authChanged = callback;
    return { data: { subscription: { unsubscribe: jest.fn() } } } as never;
  });
  const exchange = async () => {
    await Promise.resolve();
    current = recovered;
    authChanged('SIGNED_IN', recovered);
    return { data: { session: recovered, user: recovered.user }, error: null };
  };
  jest.mocked(supabase!.auth.setSession).mockImplementation(exchange as never);
  jest.mocked(supabase!.auth.signInWithPassword).mockImplementation(exchange as never);
  jest.mocked(supabase!.auth.exchangeCodeForSession).mockImplementation(exchange as never);
  jest.mocked(supabase!.auth.signOut).mockImplementation(async () => {
    current = null;
    authChanged('SIGNED_OUT', null);
    return { error: null };
  });
  jest.mocked(updateRecoveryPassword).mockResolvedValue(recovered.user.id);
  jest.mocked(supabase!.auth.resetPasswordForEmail).mockResolvedValue({ data: {}, error: null });
});

test('a cold link validates and saves explicitly, then requires a new password login even on the entry route', async () => {
  await open();
  await input('short');
  await waitFor(() => expect(screen).toHaveSearchParams({}));
  expect(supabase!.auth.setSession).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('새 비밀번호')).toHaveProp('secureTextEntry', true);
  expect(screen.getByLabelText('새 비밀번호 확인')).toHaveProp('secureTextEntry', true);
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await screen.findByText('비밀번호는 10~128자로 입력해 주세요.');
  await input('new-example-password', 'different-password');
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await screen.findByText('두 비밀번호가 같지 않아요. 다시 확인해 주세요.');
  expect(updateRecoveryPassword).not.toHaveBeenCalled();
  await input();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await screen.findByRole('button', { name: '로그인' });
  expect(screen.getByText('비밀번호를 변경했어요. 새 비밀번호로 다시 로그인해 주세요.')).toBeTruthy();
  expect(updateRecoveryPassword).toHaveBeenCalledWith('new-example-password', 'synthetic-access');
  expect(supabase!.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(current).toBeNull();
  expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
  expect(screen.queryByText('인증 후 진입')).toBeNull();
  await testRouter.replace('/start');
  await fireEvent.changeText(await screen.findByLabelText('이메일'), 'member@example.com');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'old-example-password');
  jest.mocked(supabase!.auth.signInWithPassword).mockResolvedValueOnce({ data: { user: null, session: null }, error: new Error('Invalid login credentials') } as never);
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  await screen.findByText('이메일 또는 비밀번호를 확인해 주세요.');
  expect(current).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'new-example-password');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  await screen.findByText('인증 후 진입');
  expect(supabase!.auth.signInWithPassword).toHaveBeenLastCalledWith({ email: 'member@example.com', password: 'new-example-password' });
});

test('a PKCE code and a native fragment open the same recovery flow', async () => {
  jest.mocked(Linking.useURL).mockReturnValue('zipmori://reset-password#type=recovery&access_token=synthetic-access&refresh_token=synthetic-refresh');
  await open('/reset-password');
  await screen.findByLabelText('새 비밀번호');
  expect(supabase!.auth.setSession).toHaveBeenCalledTimes(1);
  await testRouter.setParams({ code: 'synthetic-code' });
  await screen.findByLabelText('새 비밀번호');
  await waitFor(() => expect(supabase!.auth.exchangeCodeForSession).toHaveBeenCalledWith('synthetic-code'));
  await waitFor(() => expect(screen).toHaveSearchParams({}));
});

test('direct access with an existing login cannot bypass the link and can request another email', async () => {
  current = recovered;
  await open('/reset-password');
  await screen.findByRole('button', { name: '재설정 메일 다시 요청' });
  expect(supabase!.auth.setSession).not.toHaveBeenCalled();
  expect(updateRecoveryPassword).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '재설정 메일 다시 요청' }));
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'member@example.com');
  await fireEvent.press(screen.getByRole('button', { name: '재설정 메일 보내기' }));
  await screen.findByText('비밀번호 재설정 메일을 보냈어요.');
});

test('expired callbacks hide server details and duplicate fields never exchange', async () => {
  jest.mocked(supabase!.auth.setSession).mockResolvedValue({ data: { session: null, user: null }, error: { code: 'otp_expired', message: 'private-server-details' } } as never);
  await open();
  await screen.findByText('복구 링크가 만료됐거나 세션이 바뀌었어요. 재설정 메일을 다시 요청해 주세요.');
  expect(screen.queryByText('private-server-details')).toBeNull();
  expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
  await testRouter.setParams({ code: 'invalid code' });
  expect(supabase!.auth.exchangeCodeForSession).not.toHaveBeenCalled();
});

test('duplicate saves are blocked and a network failure retains input for a deliberate retry', async () => {
  let rejectSave!: (error: Error) => void;
  const pending = new Promise<string>((_resolve, reject) => { rejectSave = reject; });
  jest.mocked(updateRecoveryPassword).mockReturnValueOnce(pending);
  await open();
  await input();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장 중…' }));
  expect(updateRecoveryPassword).toHaveBeenCalledTimes(1);
  await act(async () => { rejectSave(new Error('network request failed')); });
  await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.');
  expect(screen.getByLabelText('새 비밀번호')).toHaveDisplayValue('new-example-password');
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await screen.findByRole('button', { name: '로그인' });
  expect(updateRecoveryPassword).toHaveBeenCalledTimes(2);
});

test('a same-password HTTP rejection keeps recovery open and allows saving a different password', async () => {
  const fetchRequest = jest.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce({ ok: false, status: 422, json: async () => ({ code: 422, error_code: 'same_password', msg: 'private-provider-detail' }) } as Response)
    .mockResolvedValueOnce({ ok: true, json: async () => ({ id: recovered.user.id }) } as Response);
  jest.mocked(updateRecoveryPassword).mockImplementation((password, token) => requestRecoveryPassword('https://example.supabase.co', 'synthetic-publishable', password, token));
  try {
    await open();
    await input('old-example-password');
    await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
    await screen.findByText('기존 비밀번호와 같아요. 다른 비밀번호를 입력해 주세요.');
    expect(screen.getByLabelText('새 비밀번호')).toHaveDisplayValue('old-example-password');
    expect(screen.getByLabelText('새 비밀번호 확인')).toHaveDisplayValue('old-example-password');
    expect(screen.getByLabelText('새 비밀번호')).toHaveProp('secureTextEntry', true);
    expect(screen.getByRole('button', { name: '비밀번호 저장' })).toBeEnabled();
    expect(screen.queryByText('private-provider-detail')).toBeNull();
    expect(supabase!.auth.signOut).not.toHaveBeenCalled();
    expect(current).toBe(recovered);

    await input('different-example-password');
    await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
    await screen.findByRole('button', { name: '로그인' });
    expect(screen.getByText('비밀번호를 변경했어요. 새 비밀번호로 다시 로그인해 주세요.')).toBeTruthy();
    expect(updateRecoveryPassword).toHaveBeenLastCalledWith('different-example-password', 'synthetic-access');
    expect(fetchRequest).toHaveBeenCalledTimes(2);
    expect(supabase!.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(current).toBeNull();
  } finally { fetchRequest.mockRestore(); }
});

test('account changes invalidate the form and ignore an earlier save response', async () => {
  const pending = deferred<string>();
  jest.mocked(updateRecoveryPassword).mockReturnValueOnce(pending.promise);
  await open();
  await input();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await act(async () => {
    current = { user: { id: 'other-account' } } as Session;
    authChanged('SIGNED_IN', current);
  });
  await screen.findByRole('button', { name: '재설정 메일 다시 요청' });
  await act(async () => { pending.resolve(recovered.user.id); });
  expect(screen.queryByText(/비밀번호를 변경했어요/)).toBeNull();
  expect(supabase!.auth.signOut).not.toHaveBeenCalled();
  expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
});

test('a replaced link discards input and ignores the old exchange result', async () => {
  const old = deferred<Awaited<ReturnType<NonNullable<typeof supabase>['auth']['setSession']>>>();
  jest.mocked(supabase!.auth.setSession).mockReturnValueOnce(old.promise);
  await open();
  await testRouter.setParams({ code: 'new-code' });
  await screen.findByLabelText('새 비밀번호');
  await input();
  await act(async () => { old.resolve({ data: { session: recovered, user: recovered.user }, error: null }); });
  expect(screen.getByLabelText('새 비밀번호')).toHaveDisplayValue('new-example-password');
  expect(updateRecoveryPassword).not.toHaveBeenCalled();
});

test('query and fragment duplicates cannot bypass full URL validation', async () => {
  jest.mocked(Linking.useURL).mockReturnValue('zipmori://reset-password?code=one#code=two');
  await open('/reset-password?code=one');
  await screen.findByRole('button', { name: '재설정 메일 다시 요청' });
  expect(supabase!.auth.exchangeCodeForSession).not.toHaveBeenCalled();
});

test('a credential-free URL notification after cleanup preserves recovery, but an explicit error closes it', async () => {
  await open();
  await input();
  // Expo Linking on web can report the current, already-sanitized URL on a window message.
  jest.mocked(Linking.useURL).mockReturnValue('http://localhost:8081/reset-password');
  await testRouter.setParams({ notification: 'url-cleaned' });
  expect(screen.getByLabelText('새 비밀번호')).toHaveDisplayValue('new-example-password');
  expect(supabase!.auth.setSession).toHaveBeenCalledTimes(1);

  jest.mocked(Linking.useURL).mockReturnValue('http://localhost:8081/reset-password#error_code=otp_expired');
  await testRouter.setParams({ notification: 'new-error' });
  await screen.findByRole('button', { name: '재설정 메일 다시 요청' });
  expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
});

test('a delayed initial session cannot replace the recovered account', async () => {
  const initial = deferred<Awaited<ReturnType<NonNullable<typeof supabase>['auth']['getSession']>>>();
  jest.mocked(supabase!.auth.getSession).mockReturnValueOnce(initial.promise);
  await open();
  await screen.findByLabelText('새 비밀번호');
  await act(async () => { initial.resolve({ data: { session: null }, error: null }); });
  await input();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await screen.findByRole('button', { name: '로그인' });
});

test('a cleanup failure retries signing out without sending the password update again', async () => {
  jest.mocked(supabase!.auth.signOut).mockResolvedValueOnce({ error: new Error('storage unavailable') } as never);
  await open();
  await input();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await screen.findByText('비밀번호는 변경됐지만 로그인 준비를 마치지 못했어요. 다시 시도해 주세요.');
  expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
  expect(screen.queryByRole('button', { name: '로그인' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '로그인 화면으로' }));
  await screen.findByRole('button', { name: '로그인' });
  expect(current).toBeNull();
  expect(updateRecoveryPassword).toHaveBeenCalledTimes(1);
  expect(supabase!.auth.signOut).toHaveBeenCalledTimes(2);
});

test('a server logout failure still allows fresh login when the local recovery session was removed', async () => {
  jest.mocked(supabase!.auth.signOut).mockImplementationOnce(async () => {
    current = null;
    authChanged('SIGNED_OUT', null);
    return { error: new Error('network request failed') } as never;
  });
  await open();
  await input();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await screen.findByRole('button', { name: '로그인' });
  expect(current).toBeNull();
  expect(screen.queryByText('인증 후 진입')).toBeNull();
});

test('login from an invalid link exits recovery after successful authentication', async () => {
  await open('/reset-password');
  await fireEvent.press(await screen.findByRole('button', { name: '로그인 화면으로' }));
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'member@example.com');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'synthetic-password');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  await screen.findByText('인증 후 진입');
});

test('an expired session during save closes the form and offers another email', async () => {
  jest.mocked(updateRecoveryPassword).mockRejectedValueOnce({ status: 401, code: 'session_expired' });
  await open();
  await input();
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await screen.findByRole('button', { name: '재설정 메일 다시 요청' });
  expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
});

test('the save command rejects a different current account before sending the password', async () => {
  await open();
  await input();
  jest.mocked(supabase!.auth.getSession).mockResolvedValueOnce({ data: { session: { user: { id: 'other-account' } } as Session }, error: null });
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호 저장' }));
  await screen.findByRole('button', { name: '재설정 메일 다시 요청' });
  expect(updateRecoveryPassword).not.toHaveBeenCalled();
});
