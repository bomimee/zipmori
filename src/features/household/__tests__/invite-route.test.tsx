import type { Session } from '@supabase/supabase-js';
import type { PropsWithChildren } from 'react';
import { AppState, Text } from 'react-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, testRouter, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import InviteRoute from '../../../../app/invite';
import FamilyRoute from '../../../../app/(tabs)/family';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { HouseholdProvider } from '../HouseholdProvider';
import { readHouseholdSelection } from '../selectionStorage';
import { getInitialSession, signIn } from '@/features/auth/auth';
import { supabase } from '@/lib/supabase';
import { createHouseholdRequestId, joinHousehold, listHouseholdMembers, listHouseholds } from '../household';
import { createInviteLink } from '../inviteLinks';

jest.setTimeout(30_000);
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn() } } }));
jest.mock('@/features/auth/auth', () => ({ ...jest.requireActual('@/features/auth/auth'), getInitialSession: jest.fn(), signIn: jest.fn() }));
jest.mock('../household', () => ({
  ...jest.requireActual('../household'), createHouseholdRequestId: jest.fn(), joinHousehold: jest.fn(),
  listHouseholds: jest.fn(), listHouseholdMembers: jest.fn(),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('../selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));

const token = 'a'.repeat(64);
const session = { user: { id: '11111111-1111-4111-8111-111111111111' } } as Session;
const home = { id: '33333333-3333-4333-8333-333333333333', name: '참여한 가족', version: 1 };
let authChanged: (event: 'SIGNED_IN' | 'SIGNED_OUT', next: Session | null) => void;

function TestRoot() { return <AuthProvider><HouseholdProvider><Stack screenOptions={{ headerShown: false }} /></HouseholdProvider></AuthProvider>; }
function Viewport({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>{children}</SafeAreaProvider>;
}
async function open(initialUrl = createInviteLink(token)) {
  return renderRouter({ _layout: TestRoot, index: () => <Text>시작 화면</Text>, start: () => <Text>시작 화면</Text>, invite: InviteRoute, '(tabs)/family': FamilyRoute }, { initialUrl, wrapper: Viewport });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(supabase!.auth.onAuthStateChange).mockImplementation((callback) => {
    authChanged = callback;
    return { data: { subscription: { unsubscribe: jest.fn() } } } as never;
  });
  jest.mocked(getInitialSession).mockResolvedValue(session);
  jest.mocked(readHouseholdSelection).mockResolvedValue(null);
  jest.mocked(signIn).mockImplementation(async () => { authChanged('SIGNED_IN', session); return { error: null } as never; });
  jest.mocked(createHouseholdRequestId).mockReturnValue('44444444-4444-4444-8444-444444444444');
  jest.mocked(joinHousehold).mockResolvedValue({ household_id: home.id, role: 'MEMBER' });
  jest.mocked(listHouseholds).mockResolvedValue([{ ...home, id: 'other-home', name: '기존 가족' }, home]);
  jest.mocked(listHouseholdMembers).mockResolvedValue([{ household_id: home.id, user_id: session.user.id, role: 'MEMBER', joined_at: '2026-11-19T00:00:00Z' }]);
});
afterEach(() => { jest.restoreAllMocks(); });

test('a cold invite survives login, clears its route token, requires consent and selects the joined family', async () => {
  jest.mocked(getInitialSession).mockResolvedValue(null);
  await open();
  await screen.findByText(/가족 초대를 받았어요/);
  await waitFor(() => expect(screen).toHaveSearchParams({}));
  await fireEvent.changeText(screen.getByLabelText('이메일'), 'synthetic@example.com');
  await fireEvent.changeText(screen.getByLabelText('비밀번호'), 'synthetic-password');
  await fireEvent.press(screen.getByRole('button', { name: '로그인' }));
  await screen.findByRole('button', { name: '가족 공간 참여하기' });
  expect(joinHousehold).not.toHaveBeenCalled();
  expect(screen.queryByText(token)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 참여하기' }));
  await screen.findByRole('button', { name: '선택됨 · 참여한 가족' });
  expect(screen).toHavePathname('/family');
  expect(joinHousehold).toHaveBeenCalledWith(token, '44444444-4444-4444-8444-444444444444');
});

test('an uncertain response blocks duplicate taps and retries the same request', async () => {
  const command = deferred<{ household_id: string; role: 'MEMBER' }>();
  jest.mocked(joinHousehold).mockReturnValueOnce(command.promise).mockRejectedValueOnce(new Error('network')).mockResolvedValue({ household_id: home.id, role: 'MEMBER' });
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: '가족 공간 참여하기' }));
  await fireEvent.press(screen.getByRole('button', { name: '참여하는 중…' }));
  expect(joinHousehold).toHaveBeenCalledTimes(1);
  await act(async () => { command.resolve({ household_id: home.id, role: 'MEMBER' }); });
  await screen.findByRole('button', { name: '선택됨 · 참여한 가족' });
  await act(async () => { router.push(`/invite?token=${token}`); });
  await fireEvent.press(await screen.findByRole('button', { name: '가족 공간 참여하기' }));
  await screen.findByText(/참여 결과를 확인하지 못했어요/);
  await fireEvent.press(screen.getByRole('button', { name: '같은 요청으로 다시 확인' }));
  await screen.findByRole('button', { name: '선택됨 · 참여한 가족' });
  expect(jest.mocked(joinHousehold).mock.calls[2]).toEqual(jest.mocked(joinHousehold).mock.calls[1]);
  expect(createHouseholdRequestId).toHaveBeenCalledTimes(2);
});

test('a replaced warm invite ignores an old response and account changes require fresh confirmation', async () => {
  const old = deferred<{ household_id: string; role: 'MEMBER' }>();
  const oldAccount = deferred<{ household_id: string; role: 'MEMBER' }>();
  jest.mocked(joinHousehold).mockReturnValueOnce(old.promise).mockReturnValueOnce(oldAccount.promise);
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: '가족 공간 참여하기' }));
  await testRouter.setParams({ token: 'b'.repeat(64) });
  await screen.findByRole('button', { name: '가족 공간 참여하기' });
  await act(async () => { old.resolve({ household_id: 'stale-home', role: 'MEMBER' }); });
  expect(screen).toHavePathname('/invite');
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 참여하기' }));
  await act(async () => { authChanged('SIGNED_IN', { user: { id: 'other-account' } } as Session); });
  await act(async () => { oldAccount.resolve({ household_id: 'stale-account-home', role: 'MEMBER' }); });
  expect(screen).toHavePathname('/invite');
  expect(joinHousehold).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 참여하기' }));
  await screen.findByRole('button', { name: '선택됨 · 참여한 가족' });
  expect(joinHousehold).toHaveBeenLastCalledWith('b'.repeat(64), expect.any(String));
  expect(createHouseholdRequestId).toHaveBeenCalledTimes(3);
});

test('malformed and duplicate route tokens never call join; a rejected invite has no ambiguous retry', async () => {
  await open('/invite?token=short&token=also-short');
  await screen.findByText(/초대 링크를 확인할 수 없어요/);
  expect(joinHousehold).not.toHaveBeenCalled();
  await testRouter.setParams({ token });
  jest.mocked(joinHousehold).mockRejectedValueOnce({ code: 'PT404', message: 'sensitive server details' });
  await fireEvent.press(await screen.findByRole('button', { name: '가족 공간 참여하기' }));
  await screen.findByText('초대가 만료됐거나 사용할 수 없어요. 관리자에게 새 초대를 요청해 주세요.');
  expect(screen.queryByRole('button', { name: '같은 요청으로 다시 확인' })).toBeNull();
  expect(screen.queryByText('sensitive server details')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '초대 닫기' }));
  await screen.findByText('시작 화면');
});

test('a join receipt cannot open a household before a successful server membership recheck', async () => {
  await open();
  await screen.findByRole('button', { name: '가족 공간 참여하기' });
  // Let the initial account lookup settle before rejecting the post-command lookup.
  await waitFor(() => expect(listHouseholds).toHaveBeenCalled());
  jest.mocked(listHouseholds).mockRejectedValueOnce(new Error('network')).mockResolvedValue([{ ...home, id: 'other-home', name: '기존 가족' }, home]);
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 참여하기' }));
  await screen.findByText('참여 요청은 처리됐지만 가족 공간을 확인하지 못했어요. 같은 요청으로 다시 확인해 주세요.');
  expect(screen).toHavePathname('/invite');
  await fireEvent.press(screen.getByRole('button', { name: '같은 요청으로 다시 확인' }));
  await screen.findByRole('button', { name: '선택됨 · 참여한 가족' });
  expect(jest.mocked(joinHousehold).mock.calls[1]).toEqual(jest.mocked(joinHousehold).mock.calls[0]);
  expect(createHouseholdRequestId).toHaveBeenCalledTimes(1);
});
