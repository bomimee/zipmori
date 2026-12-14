import type { UserIdentity } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SocialAuthError, type SocialProvider } from '@/features/auth/socialAuth';
import { LoginMethods, type LoginMethodsApi } from '../LoginMethods';

// SET-003 (S18-C): the ways into the account, linking a provider and unlinking one (never the last).
jest.setTimeout(30_000);
jest.mock('@/lib/supabase', () => ({ supabase: null, createOAuthClient: jest.fn() }));

const identity = (provider: string, email?: string) => ({ identity_id: `id-${provider}`, provider, identity_data: email ? { email } : {} }) as unknown as UserIdentity;
const emailLogin = identity('email', 'me@example.com');
const kakaoLogin = identity('kakao');

type FakeApi = { list: jest.Mock; link: jest.Mock; unlink: jest.Mock };
function api(identities: UserIdentity[]): FakeApi {
  return { list: jest.fn().mockResolvedValue(identities), link: jest.fn().mockResolvedValue('done'), unlink: jest.fn().mockResolvedValue(undefined) };
}
async function show(fake: FakeApi, providers: SocialProvider[] = ['google', 'kakao', 'naver']) {
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <LoginMethods providers={providers} api={fake as unknown as LoginMethodsApi} />
  </SafeAreaProvider>);
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const buttons = () => screen.queryAllByText(/(연결 해제|연결하기)$/).map((label) => label.props.children);

test('a build without social logins shows no card and asks nothing', async () => {
  const fake = api([emailLogin]);
  await show(fake, []);
  expect(screen.queryByText('로그인 방법')).toBeNull();
  expect(fake.list).not.toHaveBeenCalled();
});

test('the card lists every way in and offers the providers not yet linked', async () => {
  await show(api([emailLogin, kakaoLogin]));
  expect(await screen.findByText('이메일 · me@example.com')).toBeTruthy();
  expect(screen.getByText('카카오')).toBeTruthy();
  expect(buttons()).toEqual(['카카오 연결 해제', 'Google 연결하기', '네이버 연결하기']);
});

test('the only way in has no unlink button', async () => {
  await show(api([identity('custom:naver')]));
  expect(await screen.findByText('네이버')).toBeTruthy();
  expect(buttons()).toEqual(['Google 연결하기', '카카오 연결하기']);
});

test('unlinking asks first, then removes the login and reads the list again', async () => {
  const fake = api([emailLogin, kakaoLogin]);
  await show(fake);
  await screen.findByText('카카오');
  await press('카카오 연결 해제');
  expect(screen.getByText('카카오 로그인을 이 계정에서 뺄까요? 다시 연결하기 전에는 카카오로 이 계정에 들어올 수 없어요.')).toBeTruthy();
  await press('취소');
  expect(fake.unlink).not.toHaveBeenCalled();
  await press('카카오 연결 해제');
  fake.list.mockResolvedValue([emailLogin]);
  await press('연결 해제');
  expect(await screen.findByText('카카오 로그인 연결을 해제했어요.')).toBeTruthy();
  expect(fake.unlink).toHaveBeenCalledWith(kakaoLogin);
  await waitFor(() => expect(buttons()).toEqual(['Google 연결하기', '카카오 연결하기', '네이버 연결하기']));
  expect(fake.list).toHaveBeenCalledTimes(2);
});

test('linking reports done, cancelled or why it failed, and reads the list again', async () => {
  const fake = api([emailLogin]);
  await show(fake);
  await screen.findByText('이메일 · me@example.com');
  fake.list.mockResolvedValue([emailLogin, identity('google', 'me@gmail.com')]);
  await press('Google 연결하기');
  expect(await screen.findByText('Google 로그인을 연결했어요. 이제 Google로도 이 계정에 들어올 수 있어요.')).toBeTruthy();
  expect(fake.link).toHaveBeenCalledWith('google');
  expect(await screen.findByText('Google · me@gmail.com')).toBeTruthy();

  fake.link.mockResolvedValueOnce('cancelled');
  await press('네이버 연결하기');
  expect(await screen.findByText('네이버 연결을 취소했어요.')).toBeTruthy();
  fake.link.mockRejectedValueOnce(new SocialAuthError('identity_already_exists'));
  await press('카카오 연결하기');
  expect(await screen.findByText('이 로그인은 이미 다른 집모리 계정에 연결돼 있어요. 그 계정으로 로그인해 주세요.')).toBeTruthy();
});

test('a list that cannot be read says so', async () => {
  const fake = api([]);
  fake.list.mockRejectedValue(new Error('Network request failed'));
  await show(fake);
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.queryByText('로그인 방법을 확인하고 있어요…')).toBeNull();
});
