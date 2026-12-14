import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AuthScreen } from '../AuthScreen';
import { AuthProvider } from '../AuthProvider';
import { signInWithSocial, SocialAuthError } from '../socialAuth';
import { supabase } from '@/lib/supabase';

// COM001_BTN_Social (S18-C): the buttons follow this build's providers; the OAuth round trip itself is in socialAuth.test.
jest.setTimeout(30_000);
jest.mock('../socialAuth', () => ({ ...jest.requireActual('../socialAuth'), signInWithSocial: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: jest.fn(), onAuthStateChange: jest.fn() } } }));

beforeEach(() => {
  jest.mocked(supabase!.auth.getSession).mockResolvedValue({ data: { session: null }, error: null });
  jest.mocked(supabase!.auth.onAuthStateChange).mockReturnValue({ data: { subscription: { unsubscribe: jest.fn() } } } as never);
  jest.mocked(signInWithSocial).mockReset();
});

async function open(props: Parameters<typeof AuthScreen>[0] = {}) {
  await render(<AuthProvider><AuthScreen {...props} /></AuthProvider>);
}
const socialButtons = () => screen.queryAllByText(/^(Google|카카오|네이버)로 계속하기$/).map((label) => label.props.children);

test('no provider switched on, no social buttons', async () => {
  await open({ providers: [] });
  expect(screen.queryByText('다른 방법으로 계속하기')).toBeNull();
  expect(socialButtons()).toEqual([]);
});

test('the switched-on providers show on login and sign-up, but not on password reset', async () => {
  await open({ providers: ['google', 'kakao', 'naver'] });
  expect(screen.getByText('다른 방법으로 계속하기')).toBeTruthy();
  expect(socialButtons()).toEqual(['Google로 계속하기', '카카오로 계속하기', '네이버로 계속하기']);
  await fireEvent.press(screen.getByRole('button', { name: '처음 오셨나요? 가입하기' }));
  expect(socialButtons()).toHaveLength(3);
  await fireEvent.press(screen.getByRole('button', { name: '비밀번호를 잊으셨나요?' }));
  expect(socialButtons()).toEqual([]);
});

test('a finished social sign-in continues like a login; a cancelled one only says so', async () => {
  const onAuthenticated = jest.fn();
  const socialDeps = { web: false };
  jest.mocked(signInWithSocial).mockResolvedValueOnce('done').mockResolvedValueOnce('cancelled');
  await open({ providers: ['google', 'kakao'], onAuthenticated, socialDeps });
  await fireEvent.press(screen.getByRole('button', { name: 'Google로 계속하기' }));
  await waitFor(() => expect(onAuthenticated).toHaveBeenCalledTimes(1));
  expect(signInWithSocial).toHaveBeenCalledWith('google', socialDeps);

  await fireEvent.press(screen.getByRole('button', { name: '카카오로 계속하기' }));
  expect(await screen.findByText('카카오 로그인을 취소했어요.')).toBeTruthy();
  expect(signInWithSocial).toHaveBeenLastCalledWith('kakao', socialDeps);
  expect(onAuthenticated).toHaveBeenCalledTimes(1);
});

test('a failed social sign-in explains why, and the buttons wait while one is open', async () => {
  let finish: (value: never) => void = () => undefined;
  jest.mocked(signInWithSocial).mockImplementationOnce(() => new Promise((_resolve, reject) => { finish = reject; }));
  await open({ providers: ['naver'] });
  await fireEvent.press(screen.getByRole('button', { name: '네이버로 계속하기' }));
  expect(screen.getByRole('button', { name: '네이버로 계속하기' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: '네이버로 계속하기' }));
  expect(signInWithSocial).toHaveBeenCalledTimes(1);
  finish(new SocialAuthError('signup_disabled') as never);
  expect(await screen.findByText('지금은 새 계정을 만들 수 없어요. 이미 있는 계정으로 로그인해 주세요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '네이버로 계속하기' })).toBeEnabled();
});
