import type { PropsWithChildren } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { usePathname } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAuth } from '@/features/auth/AuthProvider';
import { NoticeGate, type NoticeApi } from '../NoticeGate';
import type { AppNotice } from '../notices';

// S18-N: the operator's notices over the app, once per account, oldest first.
jest.setTimeout(30_000);
jest.mock('expo-router', () => ({ usePathname: jest.fn() }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

type FakeApi = { [K in keyof NoticeApi]: jest.Mock };
const signedIn = (id = 'me', metadata: Record<string, unknown> = {}) =>
  ({ user: { id, app_metadata: { provider: 'email' }, user_metadata: metadata } }) as unknown as Session;
const notice = (id: string, extra: Partial<AppNotice> = {}): AppNotice => ({
  id, title: `공지 ${id}`, body: `${id} 내용`, link_url: null, starts_at: '2026-12-21T01:00:00Z', ...extra,
});
const gone = Object.assign(new Error('NOT_FOUND'), { code: 'PT404' });

let foreground: ((state: AppStateStatus) => void) | undefined;
function Viewport({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>{children}</SafeAreaProvider>;
}
const fakeApi = (first: AppNotice[] | Error): FakeApi => ({
  get: first instanceof Error ? jest.fn().mockRejectedValue(first) : jest.fn().mockResolvedValue(first),
  read: jest.fn().mockResolvedValue(undefined),
  open: jest.fn().mockResolvedValue({ type: 'dismiss' }),
});
async function show(session: Session | null, api: FakeApi, path = '/home') {
  jest.mocked(usePathname).mockReturnValue(path);
  jest.mocked(useAuth).mockReturnValue({ session, loading: false, configured: true, refresh: jest.fn() });
  return render(<Viewport><NoticeGate api={api as unknown as NoticeApi} /></Viewport>);
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  jest.clearAllMocks();
  foreground = undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    foreground = listener as (state: AppStateStatus) => void;
    return { remove: jest.fn() };
  });
});
afterEach(() => { jest.restoreAllMocks(); });

test('nothing shows when signed out, before the sign-up agreements, without notices, without S18-N, or when the check fails', async () => {
  const out = fakeApi([notice('a')]);
  await show(null, out);
  expect(out.get).not.toHaveBeenCalled();
  const social = fakeApi([notice('a')]);
  await show({ user: { id: 'me', app_metadata: { provider: 'kakao' }, user_metadata: {} } } as unknown as Session, social);
  expect(social.get).not.toHaveBeenCalled();
  for (const first of [[], new Error('Network request failed')]) {
    const api = fakeApi(first);
    await show(signedIn(), api);
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('공지')).toBeNull();
    await screen.unmount();
  }
});

test('the oldest notice shows with its day and paragraphs; confirming reads it and moves on until none are left', async () => {
  const api = fakeApi([
    notice('a', { title: '이용약관이 바뀌어요', body: '2027년 1월 21일부터 새 약관을 적용해요.\n\n바뀌는 내용은\n아래 링크에 있어요.', starts_at: '2026-12-31T15:30:00Z' }),
    notice('b', { title: '두 번째 공지' }),
  ]);
  await show(signedIn(), api);
  expect(await screen.findByText('이용약관이 바뀌어요')).toBeTruthy();
  expect(screen.getByText('공지')).toBeTruthy();
  // 15:30 UTC on 12-31 is already 2027-01-01 in Seoul.
  expect(screen.getByText('2027년 1월 1일 공지')).toBeTruthy();
  expect(screen.getByText('2027년 1월 21일부터 새 약관을 적용해요.')).toBeTruthy();
  expect(screen.getByText('바뀌는 내용은\n아래 링크에 있어요.')).toBeTruthy();
  expect(screen.getByText('확인하지 않은 공지가 2개 있어요. 확인하면 다음 공지를 보여 드려요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '자세히 보기' })).toBeNull();
  expect(screen.queryByText('두 번째 공지')).toBeNull();

  await press('확인했어요');
  expect(await screen.findByText('두 번째 공지')).toBeTruthy();
  expect(api.read).toHaveBeenCalledWith('a');
  expect(screen.queryByText(/확인하지 않은 공지가/)).toBeNull();
  await press('확인했어요');
  await waitFor(() => expect(screen.queryByText('공지')).toBeNull());
  expect(api.read.mock.calls).toEqual([['a'], ['b']]);
});

test('a link opens in the browser and confirming stays possible; a link that fails to open says so', async () => {
  const api = fakeApi([notice('a', { link_url: 'https://bomimee.github.io/zipmori/terms/' })]);
  let close: (value: unknown) => void = () => undefined;
  api.open.mockImplementationOnce(() => new Promise((resolve) => { close = resolve; }));
  await show(signedIn(), api);
  await screen.findByText('공지 a');
  await press('자세히 보기');
  expect(api.open).toHaveBeenCalledWith('https://bomimee.github.io/zipmori/terms/');
  expect(screen.getByRole('button', { name: '확인했어요' })).toBeEnabled();
  await act(async () => { close({ type: 'dismiss' }); });

  api.open.mockRejectedValueOnce(new Error('no browser'));
  await press('자세히 보기');
  expect((await screen.findByRole('alert')).props.children).toBe('링크를 열지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(api.read).not.toHaveBeenCalled();
});

test('a failed confirmation keeps the notice and says why; a notice removed meanwhile is simply gone', async () => {
  const api = fakeApi([notice('a'), notice('b')]);
  api.read.mockRejectedValueOnce(new Error('Network request failed')).mockRejectedValueOnce(gone);
  await show(signedIn(), api);
  await screen.findByText('공지 a');
  await press('확인했어요');
  expect((await screen.findByRole('alert')).props.children).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(screen.getByText('공지 a')).toBeTruthy();
  await press('확인했어요');
  expect(await screen.findByText('공지 b')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(api.read.mock.calls).toEqual([['a'], ['a']]);
  // Any other refusal is a message too, not a silent skip.
  api.read.mockRejectedValueOnce(Object.assign(new Error('NOT_SIGNED_IN'), { code: '42501' }));
  await press('확인했어요');
  expect((await screen.findByRole('alert')).props.children).toBe('공지를 확인 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  expect(screen.getByText('공지 b')).toBeTruthy();
});

test('returning to the app checks again; a check that began before a confirmation never brings the notice back', async () => {
  const api = fakeApi([]);
  await show(signedIn(), api);
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('공지')).toBeNull();

  api.get.mockResolvedValueOnce([notice('a'), notice('b')]);
  await act(async () => { foreground?.('active'); });
  expect(await screen.findByText('공지 a')).toBeTruthy();

  // This check started before 'a' was confirmed and answers after it.
  let answer: (list: AppNotice[]) => void = () => undefined;
  api.get.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  await act(async () => { foreground?.('active'); });
  await press('확인했어요');
  expect(await screen.findByText('공지 b')).toBeTruthy();
  await act(async () => { answer([notice('a'), notice('b')]); });
  expect(screen.getByText('공지 b')).toBeTruthy();
  expect(screen.queryByText('공지 a')).toBeNull();

  // Going to the background checks nothing; a failed check keeps what is shown.
  await act(async () => { foreground?.('background'); });
  expect(api.get).toHaveBeenCalledTimes(3);
  api.get.mockRejectedValueOnce(new Error('Network request failed'));
  await act(async () => { foreground?.('active'); });
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(4));
  expect(screen.getByText('공지 b')).toBeTruthy();
});

test('an older check that answers late is ignored', async () => {
  let first: (list: AppNotice[]) => void = () => undefined;
  const api = fakeApi([]);
  api.get.mockImplementationOnce(() => new Promise((resolve) => { first = resolve; })).mockResolvedValueOnce([]);
  await show(signedIn(), api);
  await act(async () => { foreground?.('active'); });
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  await act(async () => { first([notice('stale')]); });
  expect(screen.queryByText('공지 stale')).toBeNull();
});

test('the password reset screen stays clear; another account checks its own notices', async () => {
  const api = fakeApi([notice('a')]);
  await show(signedIn(), api, '/reset-password');
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('공지 a')).toBeNull();
  jest.mocked(usePathname).mockReturnValue('/home');
  await screen.rerender(<Viewport><NoticeGate api={api as unknown as NoticeApi} /></Viewport>);
  expect(await screen.findByText('공지 a')).toBeTruthy();

  // 'me' confirms 'a'; then 'you' signs in on the same device and still sees it.
  await press('확인했어요');
  await waitFor(() => expect(screen.queryByText('공지 a')).toBeNull());
  jest.mocked(useAuth).mockReturnValue({ session: signedIn('you'), loading: false, configured: true, refresh: jest.fn() });
  await screen.rerender(<Viewport><NoticeGate api={api as unknown as NoticeApi} /></Viewport>);
  expect(await screen.findByText('공지 a')).toBeTruthy();
  expect(api.get).toHaveBeenCalledTimes(2);
});
