import type { Session } from '@supabase/supabase-js';
import type { PropsWithChildren } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import EntryRoute from '../../../../app/index';
import HouseholdsRoute from '../../../../app/households';
import TabLayout from '../../../../app/(tabs)/_layout';
import HomeRoute from '../../../../app/(tabs)/index';
import FamilyRoute from '../../../../app/(tabs)/family';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { getInitialSession } from '@/features/auth/auth';
import { supabase } from '@/lib/supabase';
import { HouseholdProvider } from '../HouseholdProvider';
import { createHousehold, createHouseholdRequestId, joinHousehold, listHouseholds, listHouseholdMembers, type Household } from '../household';
import { readHouseholdSelection, writeHouseholdSelection } from '../selectionStorage';
import { getHomeSummary, listHomeTasks, listUpcoming } from '@/features/home/home';

jest.setTimeout(30_000);
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(), signInWithPassword: jest.fn() } } }));
jest.mock('@/features/auth/auth', () => ({ ...jest.requireActual('@/features/auth/auth'), getInitialSession: jest.fn() }));
jest.mock('../household', () => ({
  ...jest.requireActual('../household'), createHousehold: jest.fn(), createHouseholdRequestId: jest.fn(),
  joinHousehold: jest.fn(), listHouseholds: jest.fn(), listHouseholdMembers: jest.fn(),
}));
jest.mock('../selectionStorage', () => ({ readHouseholdSelection: jest.fn(), writeHouseholdSelection: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/features/home/home', () => ({
  ...jest.requireActual('@/features/home/home'), getHomeSummary: jest.fn(), listHomeTasks: jest.fn(), listUpcoming: jest.fn(),
}));

const session = { user: { id: 'account-a' } } as Session;
const home = { id: 'home-a', name: '우리 가족', version: 1 };
const other = { id: 'home-b', name: '다른 가족', version: 2 };
let authChanged: (event: 'SIGNED_IN' | 'SIGNED_OUT', next: Session | null) => void;
let foreground: (state: AppStateStatus) => void;

function Root() { return <AuthProvider><HouseholdProvider><Stack screenOptions={{ headerShown: false }} /></HouseholdProvider></AuthProvider>; }
function Viewport({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>{children}</SafeAreaProvider>;
}
async function open(initialUrl = '/') {
  return renderRouter({ _layout: Root, index: EntryRoute, start: EntryRoute, households: HouseholdsRoute,
    '(tabs)/_layout': TabLayout, '(tabs)/index': HomeRoute, '(tabs)/family': FamilyRoute,
  }, { initialUrl, wrapper: Viewport });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  jest.resetAllMocks();
  // Like AppState, every registered listener hears the change (the home cards listen too).
  const listeners = new Set<(state: AppStateStatus) => void>();
  foreground = (state) => { listeners.forEach((listener) => listener(state)); };
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => {
    listeners.add(callback);
    return { remove: jest.fn(() => { listeners.delete(callback); }) };
  });
  jest.mocked(supabase!.auth.onAuthStateChange).mockImplementation((callback) => {
    authChanged = callback;
    return { data: { subscription: { unsubscribe: jest.fn() } } } as never;
  });
  jest.mocked(getInitialSession).mockResolvedValue(session);
  jest.mocked(listHouseholds).mockResolvedValue([]);
  jest.mocked(listHouseholdMembers).mockResolvedValue([]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(null);
  jest.mocked(writeHouseholdSelection).mockResolvedValue(undefined);
  jest.mocked(createHouseholdRequestId).mockReturnValue('same-request');
  jest.mocked(getHomeSummary).mockResolvedValue({ today_task_count: 0, overdue_task_count: 0, replace_count: 0, expiry_count: 0 });
  jest.mocked(listHomeTasks).mockResolvedValue([]);
  jest.mocked(listUpcoming).mockResolvedValue({ entries: [], failed: [] });
});
afterEach(() => { jest.restoreAllMocks(); });

test('a direct tab URL requires authentication and never queries anonymous households', async () => {
  jest.mocked(getInitialSession).mockResolvedValue(null);
  await open('/(tabs)/family');
  await screen.findByRole('button', { name: '로그인' });
  expect(listHouseholds).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '가족 공간 만들기' })).toBeNull();
});

test('session recovery waits before checking membership or showing onboarding', async () => {
  const recovered = deferred<Session | null>();
  jest.mocked(getInitialSession).mockReturnValueOnce(recovered.promise);
  await open();
  expect(screen.getByRole('progressbar')).toBeTruthy();
  expect(listHouseholds).not.toHaveBeenCalled();
  await act(async () => { recovered.resolve(session); });
  await screen.findByRole('header', { name: '가족 공간 시작' });
  expect(screen.queryByRole('header', { name: '집모리' })).toBeNull();
});

test('TC-001 (COM-001): a normal login enters the home of the household in use', async () => {
  jest.mocked(getInitialSession).mockResolvedValue(null);
  jest.mocked(listHouseholds).mockResolvedValue([home]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(home.id);
  // Supabase reports the new session through the auth listener once the password is accepted.
  jest.mocked(supabase!.auth.signInWithPassword).mockImplementation(async () => {
    authChanged('SIGNED_IN', session);
    return { data: { session, user: session.user }, error: null } as never;
  });
  await open('/');
  await fireEvent.changeText(await screen.findByLabelText('이메일'), ' me@example.com ');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'synthetic-test-value');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  await screen.findByRole('header', { name: '집모리' });
  expect(screen.getByRole('header', { name: '우리 가족' })).toBeTruthy();
  expect(supabase!.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'me@example.com', password: 'synthetic-test-value' });
  expect(screen).toHavePathname('/');
});

test('an empty household session blocks duplicate creation and continues only to a verified home', async () => {
  const command = deferred<{ household_id: string; version: number }>();
  jest.mocked(createHousehold).mockReturnValueOnce(command.promise).mockResolvedValueOnce({ household_id: home.id, version: 1 });
  await open('/(tabs)/family');
  await screen.findByRole('header', { name: '가족 공간 시작' });
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 만들기' }));
  await screen.findByText('가족 공간 이름은 1~50자로 입력해 주세요.');
  expect(createHousehold).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('이름'), ' 우리 가족 ');
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 만들기' }));
  await fireEvent.press(screen.getByRole('button', { name: '만드는 중…' }));
  expect(createHousehold).toHaveBeenCalledTimes(1);
  // A command receipt alone does not grant access to a household.
  await act(async () => { command.resolve({ household_id: home.id, version: 1 }); });
  await screen.findByText('가족 공간을 만들었어요.');
  expect(screen.queryByRole('button', { name: '가족 공간으로 계속' })).toBeNull();
  // The receipt alone did not grant access; a new server list must include it.
  jest.mocked(listHouseholds).mockResolvedValue([home]);
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 새로고침' }));
  await screen.findByRole('button', { name: '선택됨 · 우리 가족' });
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간으로 계속' }));
  await screen.findByRole('header', { name: '집모리' });
  expect(screen.getByRole('header', { name: '우리 가족' })).toBeTruthy();
  expect(screen.queryByText(/아직 연결된 가족 공간이 없어요/)).toBeNull();
});

test('a failed create preserves input and retries its UUID instead of creating another household', async () => {
  jest.mocked(createHousehold).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ household_id: home.id, version: 1 });
  await open();
  await fireEvent.changeText(await screen.findByLabelText('이름'), '우리 가족');
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 만들기' }));
  await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.');
  expect(screen.getByLabelText('이름')).toHaveDisplayValue('우리 가족');
  jest.mocked(listHouseholds).mockResolvedValue([home]);
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 만들기' }));
  await screen.findByRole('button', { name: '선택됨 · 우리 가족' });
  expect(jest.mocked(createHousehold).mock.calls).toEqual([['우리 가족', 'same-request'], ['우리 가족', 'same-request']]);
  expect(createHouseholdRequestId).toHaveBeenCalledTimes(1);
});

test('a pasted invite selects the joined household only after a fresh server list', async () => {
  jest.mocked(joinHousehold).mockResolvedValueOnce({ household_id: other.id, role: 'MEMBER' });
  await open();
  await fireEvent.changeText(await screen.findByLabelText('초대 링크 또는 코드'), 'a'.repeat(64));
  jest.mocked(listHouseholds).mockResolvedValue([home, other]);
  await fireEvent.press(screen.getByRole('button', { name: '참여하기' }));
  await screen.findByRole('button', { name: '선택됨 · 다른 가족' });
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간으로 계속' }));
  await screen.findByRole('header', { name: '다른 가족' });
  expect(joinHousehold).toHaveBeenCalledWith('a'.repeat(64), 'same-request');
});

test('multiple households require explicit selection and the family tab updates the shared home', async () => {
  jest.mocked(listHouseholds).mockResolvedValue([home, other]);
  await open();
  const next = await screen.findByRole('button', { name: '가족 공간으로 계속' });
  expect(next).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: '다른 가족' }));
  await fireEvent.press(next);
  await screen.findByRole('header', { name: '집모리' });
  expect(screen.getByRole('header', { name: '다른 가족' })).toBeTruthy();
  await fireEvent.press(screen.getByText('가족'));
  await screen.findByRole('button', { name: '선택됨 · 다른 가족' });
  await fireEvent.press(screen.getByRole('button', { name: '우리 가족' }));
  await fireEvent.press(screen.getByText('홈'));
  await screen.findByRole('header', { name: '우리 가족' });
  await waitFor(() => expect(writeHouseholdSelection).toHaveBeenLastCalledWith(session.user.id, home.id));
});

test('a remembered selection is scoped to its account and accepted only from the current server list', async () => {
  jest.mocked(readHouseholdSelection).mockResolvedValue(other.id);
  jest.mocked(listHouseholds).mockResolvedValue([home, other]);
  await open();
  await screen.findByRole('header', { name: '집모리' });
  expect(screen.getByRole('header', { name: '다른 가족' })).toBeTruthy();
  expect(readHouseholdSelection).toHaveBeenCalledWith(session.user.id);
  jest.mocked(listHouseholds).mockResolvedValue([home, { ...other, id: 'new-home' }]);
  await act(async () => { foreground('active'); });
  await screen.findByRole('header', { name: '가족 공간 시작' });
  expect(screen.getByRole('button', { name: '가족 공간으로 계속' })).toBeDisabled();
  await waitFor(() => expect(writeHouseholdSelection).toHaveBeenLastCalledWith(session.user.id, null));
});

test('a lookup failure blocks the home and creation forms until a successful retry', async () => {
  jest.mocked(listHouseholds).mockRejectedValueOnce({ message: 'private server detail' });
  await open('/(tabs)/family');
  await screen.findByRole('button', { name: '다시 시도' });
  expect(screen.queryByRole('button', { name: '가족 공간 만들기' })).toBeNull();
  expect(screen.queryByText('private server detail')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  await screen.findByRole('header', { name: '가족 공간 시작' });
});

test('foreground revalidation sends a removed member to onboarding and never keeps the old home', async () => {
  jest.mocked(listHouseholds).mockResolvedValueOnce([home]).mockResolvedValue([]);
  await open();
  await screen.findByRole('header', { name: '집모리' });
  await act(async () => { foreground('active'); });
  await screen.findByRole('header', { name: '가족 공간 시작' });
  expect(screen.queryByRole('header', { name: '우리 가족' })).toBeNull();
});

test('account changes discard delayed household responses and never inherit another account selection', async () => {
  const stale = deferred<Household[]>();
  jest.mocked(listHouseholds).mockReturnValueOnce(stale.promise).mockResolvedValueOnce([other]);
  await open();
  await waitFor(() => expect(listHouseholds).toHaveBeenCalledTimes(1));
  await act(async () => { authChanged('SIGNED_IN', { user: { id: 'account-b' } } as Session); });
  await screen.findByRole('header', { name: '집모리' });
  await act(async () => { stale.resolve([home]); });
  expect(screen.getByRole('header', { name: '다른 가족' })).toBeTruthy();
  expect(screen.queryByRole('header', { name: '우리 가족' })).toBeNull();
  expect(writeHouseholdSelection).not.toHaveBeenCalledWith('account-b', home.id);
});

test('the newest query wins and unavailable device storage does not block a valid server membership', async () => {
  const stale = deferred<Household[]>();
  jest.mocked(readHouseholdSelection).mockRejectedValue(new Error('storage unavailable'));
  jest.mocked(writeHouseholdSelection).mockRejectedValue(new Error('storage unavailable'));
  jest.mocked(listHouseholds).mockReturnValueOnce(stale.promise).mockResolvedValueOnce([other]);
  await open();
  await waitFor(() => expect(listHouseholds).toHaveBeenCalledTimes(1));
  await act(async () => { foreground('active'); });
  await screen.findByRole('header', { name: '다른 가족' });
  await act(async () => { stale.resolve([home]); });
  expect(screen.queryByRole('header', { name: '우리 가족' })).toBeNull();
});
