import type { Session } from '@supabase/supabase-js';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppState, type AppStateStatus } from 'react-native';
import { Children } from 'react';
import { useAuth } from '@/features/auth/AuthProvider';
import { FamilyScreen } from '../FamilyScreen';
import { HouseholdProvider } from '../HouseholdProvider';
import { readHouseholdSelection } from '../selectionStorage';
import {
  createHouseholdRequestId, issueHouseholdInvite, listHouseholdMembers, listHouseholds, removeHouseholdMember,
  joinHousehold, revokeHouseholdInvite, transferHouseholdAdmin, type AdminTransferResult, type HouseholdMember,
} from '../household';

// Exercise the real native UI components, including their cold first render on Windows.
jest.setTimeout(30_000);

jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../household', () => ({
  ...jest.requireActual('../household'),
  createHouseholdRequestId: jest.fn(), listHouseholds: jest.fn(), listHouseholdMembers: jest.fn(),
  transferHouseholdAdmin: jest.fn(), issueHouseholdInvite: jest.fn(),
  joinHousehold: jest.fn(), revokeHouseholdInvite: jest.fn(), removeHouseholdMember: jest.fn(),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('../selectionStorage', () => ({ readHouseholdSelection: jest.fn(), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));

const owner = '11111111-1111-4111-8111-111111111111';
const member = '22222222-2222-4222-8222-222222222222';
const home = { id: '33333333-3333-4333-8333-333333333333', name: '우리 가족', version: 1 };
const requestId = '44444444-4444-4444-8444-444444444444';
const initialMembers: HouseholdMember[] = [
  { household_id: home.id, user_id: owner, role: 'ADMIN', joined_at: '2026-11-19T00:00:00Z' },
  { household_id: home.id, user_id: member, role: 'MEMBER', joined_at: '2026-11-19T00:01:00Z' },
];
const transferredMembers: HouseholdMember[] = initialMembers.map((row) => ({ ...row, role: row.user_id === owner ? 'MEMBER' : 'ADMIN' }));
const result: AdminTransferResult = { household_id: home.id, previous_admin_id: owner, admin_id: member, version: 2 };
let foreground: (state: AppStateStatus) => void;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function openScreen() {
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}><HouseholdProvider><FamilyScreen /></HouseholdProvider></SafeAreaProvider>);
  await screen.findByRole('header', { name: '우리 가족 관리' });
}

async function prepare() {
  await fireEvent.press(await screen.findByRole('button', { name: '22222222에게 관리자 이전' }));
}

function expectNoRawLayoutText() {
  for (const view of screen.container.queryAll((node) => node.type === 'View')) {
    const children = Children.toArray(view.props.children);
    expect(children.filter((child) => typeof child === 'string' || typeof child === 'number')).toEqual([]);
  }
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => {
    foreground = callback;
    return { remove: jest.fn() };
  });
  jest.mocked(useAuth).mockReturnValue({ configured: true, loading: false, session: { user: { id: owner } } as Session, refresh: jest.fn() });
  jest.mocked(createHouseholdRequestId).mockReturnValue(requestId);
  jest.mocked(listHouseholds).mockResolvedValue([home]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(home.id);
  jest.mocked(listHouseholdMembers).mockResolvedValue(initialMembers);
  jest.mocked(transferHouseholdAdmin).mockResolvedValue(result);
});
afterEach(() => { jest.restoreAllMocks(); });

test('selecting a target requires explicit confirmation and can be cancelled', async () => {
  await openScreen();
  await prepare();
  expect(screen.getByText(`선택한 구성원: ${member}`)).toBeTruthy();
  expect(screen.getByText(/나는 일반 구성원이 되고/)).toBeTruthy();
  expect(transferHouseholdAdmin).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '이전 닫고 새로고침' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '관리자 이전 확정' })).toBeNull());
  expect(transferHouseholdAdmin).not.toHaveBeenCalled();
});

test('transfer blocks duplicate taps, clears the old invite and waits for current server roles', async () => {
  const command = deferred<AdminTransferResult>();
  const refreshed = deferred<HouseholdMember[]>();
  jest.mocked(transferHouseholdAdmin).mockReturnValueOnce(command.promise);
  jest.mocked(listHouseholdMembers).mockResolvedValueOnce(initialMembers).mockReturnValueOnce(refreshed.promise);
  jest.mocked(issueHouseholdInvite).mockResolvedValue({ household_id: home.id, invite_id: 'invite', token: 'a'.repeat(64), code: 'ABCD2345', expires_at: new Date(Date.now() + 72 * 3600_000).toISOString() });
  await openScreen();
  await fireEvent.press(await screen.findByRole('button', { name: '초대 발급' }));
  expect(await screen.findByRole('button', { name: '초대 링크 복사' })).toBeEnabled();
  await prepare();
  await fireEvent.press(screen.getByRole('button', { name: '관리자 이전 확정' }));
  await fireEvent.press(screen.getByRole('button', { name: '이전하는 중…' }));
  expect(transferHouseholdAdmin).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '초대 발급' })).toBeDisabled();
  await act(async () => { command.resolve(result); });
  await waitFor(() => expect(screen.queryByRole('button', { name: '초대 링크 복사' })).toBeNull());
  expect(screen.getByRole('button', { name: '이름 저장' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: '22222222에게 관리자 이전' })).toBeNull();
  await act(async () => { refreshed.resolve(transferredMembers); });
  await screen.findByText('11111111 · 구성원 · 나');
  expect(screen.getByRole('button', { name: '초대 발급' })).toBeDisabled();
  expect(transferHouseholdAdmin).toHaveBeenCalledWith({ requestId, householdId: home.id, userId: member, expectedVersion: 1, actorId: owner });
});

test('an uncertain response preserves the exact transfer request for retry', async () => {
  jest.mocked(transferHouseholdAdmin).mockRejectedValueOnce(new Error('network request failed'));
  await openScreen();
  await prepare();
  await fireEvent.press(screen.getByRole('button', { name: '관리자 이전 확정' }));
  await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.');
  jest.mocked(listHouseholdMembers).mockResolvedValue(transferredMembers);
  await fireEvent.press(screen.getByRole('button', { name: '같은 요청으로 다시 확인' }));
  await screen.findByText('11111111 · 구성원 · 나');
  const requests = jest.mocked(transferHouseholdAdmin).mock.calls.map(([request]) => request);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(createHouseholdRequestId).toHaveBeenCalledTimes(1);
});

test('a stale-version response requires refreshing before a new target can be chosen', async () => {
  jest.mocked(transferHouseholdAdmin).mockRejectedValueOnce({ code: 'PT409', message: 'internal database detail' });
  await openScreen();
  await prepare();
  await fireEvent.press(screen.getByRole('button', { name: '관리자 이전 확정' }));
  expect(await screen.findByText('가족 정보가 바뀌었거나 요청이 충돌했어요. 새로고침 후 다시 선택해 주세요.')).toBeTruthy();
  expect(screen.queryByText('internal database detail')).toBeNull();
  expect(screen.queryByRole('button', { name: '같은 요청으로 다시 확인' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '이전 닫고 새로고침' }));
  await screen.findByRole('button', { name: '22222222에게 관리자 이전' });
  expect(transferHouseholdAdmin).toHaveBeenCalledTimes(1);
});

test('TC-017 (FAM-002): ordinary members have no management actions', async () => {
  jest.mocked(useAuth).mockReturnValue({ configured: true, loading: false, session: { user: { id: member } } as Session, refresh: jest.fn() });
  await openScreen();
  await screen.findByText('22222222 · 구성원 · 나');
  expect(screen.queryByRole('button', { name: /에게 관리자 이전/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /님 제거$/ })).toBeNull();
  expect(screen.getByRole('button', { name: '이름 저장' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '초대 발급' })).toBeDisabled();
});

test('FAM002_BTN_RemoveMember asks first and keeps one request for a retry after a lost reply', async () => {
  let made = 0;
  jest.mocked(createHouseholdRequestId).mockImplementation(() => `remove-${++made}`);
  jest.mocked(removeHouseholdMember).mockRejectedValueOnce(new Error('Network request failed'))
    .mockResolvedValueOnce({ household_id: home.id, user_id: member, removed: true });
  await openScreen();
  await fireEvent.press(await screen.findByRole('button', { name: '22222222님 제거' }));
  expect(screen.getByText(/22222222님을 이 가족 공간에서 제거할까요\? .*다시 함께하려면 새 초대가 필요해요\./)).toBeTruthy();
  expect(removeHouseholdMember).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '제거 취소' }));
  expect(screen.queryByRole('button', { name: '제거 확인' })).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '22222222님 제거' }));
  await fireEvent.press(screen.getByRole('button', { name: '제거 확인' }));
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  jest.mocked(listHouseholdMembers).mockResolvedValue([initialMembers[0]]);
  await fireEvent.press(screen.getByRole('button', { name: '제거 확인' }));
  expect(await screen.findByText('구성원을 제거했어요.')).toBeTruthy();
  expect(jest.mocked(removeHouseholdMember).mock.calls).toEqual([[home.id, member, 'remove-2'], [home.id, member, 'remove-2']]);
  await waitFor(() => expect(screen.queryByText('22222222 · 구성원')).toBeNull());
});

test('a delayed response from another household cannot restore administrator controls', async () => {
  const stale = deferred<HouseholdMember[]>();
  const other = { ...home, id: '55555555-5555-4555-8555-555555555555', name: '다른 가족' };
  jest.mocked(listHouseholds).mockResolvedValue([home, other]);
  jest.mocked(listHouseholdMembers).mockReturnValueOnce(stale.promise).mockResolvedValueOnce([
    { ...initialMembers[0], household_id: other.id, role: 'MEMBER' },
  ]);
  await openScreen();
  await waitFor(() => expect(listHouseholdMembers).toHaveBeenCalledWith(home.id));
  await fireEvent.press(screen.getByRole('button', { name: '다른 가족' }));
  await screen.findByText('11111111 · 구성원 · 나');
  await act(async () => { stale.resolve(initialMembers); });
  expect(screen.queryByRole('button', { name: /에게 관리자 이전/ })).toBeNull();
  expect(screen.getByRole('button', { name: '초대 발급' })).toBeDisabled();
});

test('pasted invite links retry with the same UUID and select the newly joined household', async () => {
  const joined = { ...home, id: '55555555-5555-4555-8555-555555555555', name: '참여한 가족' };
  jest.mocked(joinHousehold).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ household_id: joined.id, role: 'MEMBER' });
  jest.mocked(listHouseholds).mockResolvedValueOnce([home]).mockResolvedValue([home, joined]);
  await openScreen();
  // S22-G-B: one line each above the household buttons and the code field.
  expect(screen.getByText('한 번에 한 곳만 써요.')).toBeTruthy();
  expect(screen.getByText('받은 링크나 8자리 코드를 넣어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '선택됨 · 우리 가족' }));
  await fireEvent.changeText(screen.getByLabelText('초대 링크 또는 코드'), `zipmori:///invite?token=${'a'.repeat(64)}`);
  await fireEvent.press(screen.getByRole('button', { name: '참여하기' }));
  await screen.findByText(/참여 결과를 확인하지 못했어요/);
  expect(screen.getByLabelText('초대 링크 또는 코드')).toHaveDisplayValue(`zipmori:///invite?token=${'a'.repeat(64)}`);
  await fireEvent.press(screen.getByRole('button', { name: '참여하기' }));
  await screen.findByRole('button', { name: '선택됨 · 참여한 가족' });
  expect(screen.getByLabelText('가족 공간 이름')).toHaveDisplayValue(joined.name);
  expect(jest.mocked(joinHousehold).mock.calls).toEqual([['a'.repeat(64), requestId], ['a'.repeat(64), requestId]]);
  expect(createHouseholdRequestId).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('초대 링크 또는 코드')).toHaveDisplayValue('');
});

test('revoking an invite removes its copy and share actions', async () => {
  jest.mocked(issueHouseholdInvite).mockResolvedValue({ household_id: home.id, invite_id: 'invite', token: 'a'.repeat(64), code: 'ABCD2345', expires_at: new Date(Date.now() + 72 * 3600_000).toISOString() });
  jest.mocked(revokeHouseholdInvite).mockResolvedValue({ household_id: home.id, invite_id: 'invite', revoked: true });
  await openScreen();
  await fireEvent.press(await screen.findByRole('button', { name: '초대 발급' }));
  await screen.findByRole('button', { name: '초대 링크 복사' });
  // S22-G-B: the result alone; the copy and share buttons are right below it.
  expect(screen.getByText('새 초대를 발급했어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '초대 취소' }));
  await screen.findByText('초대를 취소했어요.');
  expect(screen.queryByRole('button', { name: '초대 링크 공유' })).toBeNull();
  expect(screen.queryByText('초대 코드: ABCD-2345')).toBeNull();
  expect(screen.queryByRole('button', { name: '초대 코드 복사' })).toBeNull();
});

test('foreground revalidation blocks old administrator actions while current roles are reloaded', async () => {
  jest.mocked(issueHouseholdInvite).mockResolvedValue({ household_id: home.id, invite_id: 'invite', token: 'a'.repeat(64), code: 'ABCD2345', expires_at: new Date(Date.now() + 72 * 3600_000).toISOString() });
  const roles = deferred<HouseholdMember[]>();
  await openScreen();
  await fireEvent.press(await screen.findByRole('button', { name: '초대 발급' }));
  await screen.findByRole('button', { name: '초대 링크 복사' });
  jest.mocked(listHouseholdMembers).mockReturnValueOnce(roles.promise);
  await act(async () => { foreground('active'); });
  await waitFor(() => expect(screen.getByRole('button', { name: '이름 저장' })).toBeDisabled());
  expect(screen.queryByRole('button', { name: '초대 링크 복사' })).toBeNull();
  await act(async () => { roles.resolve(transferredMembers); });
  await screen.findByText('11111111 · 구성원 · 나');
  expect(screen.getByRole('button', { name: '초대 발급' })).toBeDisabled();
});

test('TC-002 (COM-002): manual code join preserves input and UUID through throttling and blocks duplicate retries', async () => {
  const command = deferred<{ household_id: string; role: 'MEMBER' }>();
  jest.mocked(joinHousehold).mockRejectedValueOnce({ code: 'PT429', retryAfterSeconds: 900 })
    .mockReturnValueOnce(command.promise);
  await openScreen();
  expectNoRawLayoutText();
  await fireEvent.changeText(screen.getByLabelText('초대 링크 또는 코드'), 'abcd-2345');
  await fireEvent.press(screen.getByRole('button', { name: '참여하기' }));
  await screen.findByText('초대 코드 입력 시도가 너무 많아요. 약 15분 후 다시 시도해 주세요.');
  expectNoRawLayoutText();
  expect(screen.getByLabelText('초대 링크 또는 코드')).toHaveDisplayValue('abcd-2345');
  await fireEvent.press(screen.getByRole('button', { name: '참여하기' }));
  await fireEvent.press(screen.getByRole('button', { name: '참여하는 중…' }));
  expect(joinHousehold).toHaveBeenCalledTimes(2);
  await act(async () => { command.resolve({ household_id: home.id, role: 'MEMBER' }); });
  await screen.findByText('가족 공간에 참여했어요.');
  expectNoRawLayoutText();
  expect(jest.mocked(joinHousehold).mock.calls).toEqual([['ABCD2345', requestId], ['ABCD2345', requestId]]);
  expect(createHouseholdRequestId).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('초대 링크 또는 코드')).toHaveDisplayValue('');
});

test('capacity failure keeps the typed code and does not report a successful join', async () => {
  jest.mocked(joinHousehold).mockRejectedValueOnce({ code: 'PT422', message: 'private detail' });
  await openScreen();
  await fireEvent.changeText(screen.getByLabelText('초대 링크 또는 코드'), 'ABCD2345');
  await fireEvent.press(screen.getByRole('button', { name: '참여하기' }));
  await screen.findByText('가족 공간 정원이 가득 찼어요. 관리자에게 문의해 주세요.');
  expect(screen.getByLabelText('초대 링크 또는 코드')).toHaveDisplayValue('ABCD2345');
  expect(screen.queryByText('가족 공간에 참여했어요.')).toBeNull();
  expect(screen.queryByText('private detail')).toBeNull();
});
