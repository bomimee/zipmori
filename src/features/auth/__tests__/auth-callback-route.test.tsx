import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import AuthCallbackRoute from '../../../../app/auth-callback';
import { useAuth } from '../AuthProvider';

// S18-C: the route a social sign-in or link returns to.
jest.setTimeout(30_000);
jest.mock('expo-router', () => ({
  useRouter: jest.fn(),
  Redirect: ({ href }: { href: string }) => { const { Text: Label } = jest.requireActual('react-native'); return <Label>{`redirect:${href}`}</Label>; },
}));
jest.mock('../AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: null, createOAuthClient: jest.fn() }));

const router = { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() };
const session = { user: { id: 'me' } } as Session;
function Viewport({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>{children}</SafeAreaProvider>;
}
async function show(web: boolean, auth: { session: Session | null; loading?: boolean }, href = '') {
  Object.defineProperty(window, 'location', { value: { href }, configurable: true });
  jest.mocked(useAuth).mockReturnValue({ configured: true, refresh: jest.fn(), loading: false, ...auth });
  await render(<Viewport><AuthCallbackRoute web={web} /></Viewport>);
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(useRouter).mockReturnValue(router as never);
});
afterAll(() => { Reflect.deleteProperty(window, 'location'); });

test('on a phone it steps back to the screen that opened the browser sheet', async () => {
  router.canGoBack.mockReturnValue(true);
  await show(false, { session: null });
  await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
  expect(router.replace).not.toHaveBeenCalled();
});

test('on a phone opened cold from the link it goes to the start', async () => {
  router.canGoBack.mockReturnValue(false);
  await show(false, { session: null });
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
});

test('on the web it waits for the session, then goes on, to SET-003 after a link', async () => {
  await show(true, { session: null, loading: true }, 'https://zipmori.example/auth-callback#access_token=a&refresh_token=r');
  expect(screen.getByText('로그인을 확인하고 있어요…')).toBeTruthy();
  await show(true, { session }, 'https://zipmori.example/auth-callback');
  expect(screen.getByText('redirect:/')).toBeTruthy();
  await show(true, { session }, 'https://zipmori.example/auth-callback?next=settings');
  expect(screen.getByText('redirect:/settings')).toBeTruthy();
  await show(true, { session }, 'https://zipmori.example/auth-callback?next=https://evil.example');
  expect(screen.getByText('redirect:/')).toBeTruthy();
});

test('on the web a cancelled or failed return explains itself and offers the way back', async () => {
  await show(true, { session: null }, 'https://zipmori.example/auth-callback?error=access_denied');
  expect(screen.getByText('로그인을 취소했어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '로그인 화면으로' }));
  expect(router.replace).toHaveBeenCalledWith('/start');

  await show(true, { session }, 'https://zipmori.example/auth-callback?next=settings#error=server_error&error_code=identity_already_exists');
  expect(screen.getByText('이 로그인은 이미 다른 집모리 계정에 연결돼 있어요. 그 계정으로 로그인해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '계속하기' }));
  expect(router.replace).toHaveBeenLastCalledWith('/settings');

  await show(true, { session: null }, 'https://zipmori.example/auth-callback');
  expect(screen.getByText('로그인 정보를 확인하지 못했어요. 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.queryByText(/redirect:/)).toBeNull();
  expect(Text).toBeTruthy();
});
