import type { PropsWithChildren } from 'react';
import type { Session } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { useRouter } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useAuth } from '@/features/auth/AuthProvider';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { AccountRestoreGate, type RestoreApi } from '../AccountRestoreGate';

// S18-D: after signing in, an account waiting to be deleted can restore itself or sign out.
jest.setTimeout(30_000);
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'request-1') }));
jest.mock('expo-router', () => ({ useRouter: jest.fn() }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/household/HouseholdProvider', () => ({ useHousehold: jest.fn() }));
jest.mock('@/features/notifications/devicePush', () => ({ releaseDevicePush: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));

type FakeApi = { [K in keyof RestoreApi]: jest.Mock };
const replace = jest.fn();
const refresh = jest.fn();
const signedIn = { user: { id: 'me' } } as unknown as Session;
const waiting = (restorable: boolean) => ({ requested_at: '2026-12-14T06:00:00Z', purge_after: '2027-01-13T06:00:00Z', restorable });

function Viewport({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>{children}</SafeAreaProvider>;
}
async function show(session: Session | null, deletion: unknown) {
  const api: FakeApi = {
    get: deletion instanceof Error ? jest.fn().mockRejectedValue(deletion) : jest.fn().mockResolvedValue(deletion),
    cancel: jest.fn().mockResolvedValue({ cancelled: true, restored: ['home'], skipped: [] }),
    signOut: jest.fn().mockResolvedValue({ pushReleased: true }),
  };
  jest.mocked(useAuth).mockReturnValue({ session, loading: false, configured: true, refresh: jest.fn() });
  await render(<Viewport><AccountRestoreGate api={api as unknown as RestoreApi} /></Viewport>);
  return api;
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useRouter).mockReturnValue({ replace } as never);
  jest.mocked(useHousehold).mockReturnValue({ refresh } as never);
  refresh.mockResolvedValue(true);
});

test('nothing shows when signed out, for an account not waiting, or when the check fails', async () => {
  const out = await show(null, null);
  expect(out.get).not.toHaveBeenCalled();
  const fine = await show(signedIn, null);
  await waitFor(() => expect(fine.get).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('계정 복구')).toBeNull();
  const failed = await show(signedIn, new Error('Network request failed'));
  await waitFor(() => expect(failed.get).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('계정 복구')).toBeNull();
});

test('within 30 days restoring rejoins and opens the app again', async () => {
  const api = await show(signedIn, waiting(true));
  expect(await screen.findByText('탈퇴를 요청한 계정이에요.')).toBeTruthy();
  expect(screen.getByText('1월 13일 15:00 이후 계정과 혼자 쓰던 기록이 지워져요. 지금 복구하면 나갔던 가족 공간으로 돌아가요.')).toBeTruthy();
  await press('계정 복구하기');
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/start'));
  expect(api.cancel).toHaveBeenCalledWith('request-1');
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('탈퇴를 요청한 계정이에요.')).toBeNull();
});

test('households it could not rejoin are counted before the app opens', async () => {
  const api = await show(signedIn, waiting(true));
  api.cancel.mockResolvedValueOnce({ cancelled: true, restored: [], skipped: ['a', 'b'] });
  await screen.findByText('탈퇴를 요청한 계정이에요.');
  await press('계정 복구하기');
  expect(await screen.findByText('가족 공간 2곳은 그사이 닫혔거나 인원이 가득 차서 돌아가지 못했어요. 다시 초대를 받아 참여해 주세요.')).toBeTruthy();
  expect(replace).not.toHaveBeenCalled();
  await press('계속하기');
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/start'));
  expect(refresh).toHaveBeenCalledTimes(1);
});

test('after 30 days, or once the purge has started, only signing out is left', async () => {
  const late = await show(signedIn, waiting(false));
  expect(await screen.findByText('복구 기간이 지나 계정을 삭제하고 있어요. 이 계정은 복구할 수 없어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '계정 복구하기' })).toBeNull();
  await press('로그아웃');
  await waitFor(() => expect(late.signOut).toHaveBeenCalledTimes(1));

  const raced = await show(signedIn, waiting(true));
  raced.cancel.mockRejectedValueOnce({ code: 'PT409', message: 'DELETION_IN_PROGRESS' });
  await screen.findByText('탈퇴를 요청한 계정이에요.');
  await press('계정 복구하기');
  await waitFor(() => expect(screen.queryByRole('button', { name: '계정 복구하기' })).toBeNull());
  expect(screen.getAllByText('복구 기간이 지나 계정을 삭제하고 있어요. 이 계정은 복구할 수 없어요.').length).toBeGreaterThan(0);
  expect(replace).not.toHaveBeenCalled();
});
