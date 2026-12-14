import { supabase } from '@/lib/supabase';
import { clearAuthNotice, leaveAuthNotice, pendingAuthNotice } from '@/features/auth/authNotice';
import { SocialAuthError } from '@/features/auth/socialAuth';
import {
  cancelAccountDeletion, confirmWithPassword, deletionErrorMessage, getAccountDeletion, householdsToHandOver, requestAccountDeletion,
} from '../accountDeletion';

// S18-D: the withdrawal RPCs and their messages. The Supabase client is a fake.
jest.mock('expo-linking', () => ({ createURL: jest.fn(() => 'zipmori://auth-callback') }));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ createOAuthClient: jest.fn(), supabase: { rpc: jest.fn(), auth: { signInWithPassword: jest.fn() } } }));

const rpc = supabase!.rpc as jest.Mock;
const signIn = supabase!.auth.signInWithPassword as jest.Mock;

beforeEach(() => jest.resetAllMocks());

test('the RPCs send the request id and read what the server returns', async () => {
  rpc.mockResolvedValueOnce({ data: [], error: null });
  expect(await getAccountDeletion()).toBeNull();
  const waiting = { requested_at: '2026-12-14T06:00:00Z', purge_after: '2027-01-13T06:00:00Z', restorable: true };
  rpc.mockResolvedValueOnce({ data: [waiting], error: null });
  expect(await getAccountDeletion()).toEqual(waiting);
  expect(rpc).toHaveBeenLastCalledWith('get_account_deletion');

  rpc.mockResolvedValueOnce({ data: { requested_at: waiting.requested_at, purge_after: waiting.purge_after }, error: null });
  expect(await requestAccountDeletion('request-1')).toEqual({ requested_at: waiting.requested_at, purge_after: waiting.purge_after });
  expect(rpc).toHaveBeenLastCalledWith('request_account_deletion', { p_request_id: 'request-1' });
  rpc.mockResolvedValueOnce({ data: { cancelled: true, restored: ['home'], skipped: [] }, error: null });
  expect(await cancelAccountDeletion('request-2')).toEqual({ cancelled: true, restored: ['home'], skipped: [] });
  expect(rpc).toHaveBeenLastCalledWith('cancel_account_deletion', { p_request_id: 'request-2' });

  const refused = { code: '42501', message: 'REAUTH_REQUIRED' };
  rpc.mockResolvedValueOnce({ data: null, error: refused });
  await expect(requestAccountDeletion('request-3')).rejects.toBe(refused);
  rpc.mockResolvedValueOnce({ data: null, error: refused });
  await expect(getAccountDeletion()).rejects.toBe(refused);
});

test('the password check is a new sign-in that must be the same account', async () => {
  signIn.mockResolvedValueOnce({ data: { user: { id: 'me' } }, error: null });
  await confirmWithPassword('me@example.com', 'secret-pass', 'me');
  expect(signIn).toHaveBeenCalledWith({ email: 'me@example.com', password: 'secret-pass' });
  signIn.mockResolvedValueOnce({ data: { user: { id: 'someone-else' } }, error: null });
  await expect(confirmWithPassword('me@example.com', 'secret-pass', 'me')).rejects.toThrow('ACCOUNT_CHANGED');
  const wrong = new Error('Invalid login credentials');
  signIn.mockResolvedValueOnce({ data: { user: null }, error: wrong });
  await expect(confirmWithPassword('me@example.com', 'nope', 'me')).rejects.toBe(wrong);
});

test('errors read as next steps, and the admin hand-over names the households', () => {
  const handOver = { code: '22023', message: 'TRANSFER_ADMIN_FIRST', details: '우리 집\n 본가 \n' };
  expect(householdsToHandOver(handOver)).toEqual(['우리 집', '본가']);
  expect(householdsToHandOver(new Error('x'))).toEqual([]);
  expect(deletionErrorMessage(handOver)).toBe('관리자인 가족 공간에 다른 구성원이 있어요. 먼저 관리자를 넘겨 주세요. (우리 집, 본가)');
  expect(deletionErrorMessage({ code: '22023', message: 'TRANSFER_ADMIN_FIRST' })).toBe('관리자인 가족 공간에 다른 구성원이 있어요. 먼저 관리자를 넘겨 주세요.');
  expect(deletionErrorMessage({ code: '42501', message: 'REAUTH_REQUIRED' })).toBe('본인 확인이 필요해요. 다시 로그인해 확인해 주세요.');
  expect(deletionErrorMessage({ code: 'PT409', message: 'DELETION_IN_PROGRESS' })).toBe('복구 기간이 지나 계정을 삭제하고 있어요. 이 계정은 복구할 수 없어요.');
  expect(deletionErrorMessage(new Error('ACCOUNT_CHANGED'))).toBe('다른 계정으로 확인됐어요. 탈퇴하려는 계정으로 다시 확인해 주세요.');
  expect(deletionErrorMessage(new SocialAuthError('other_account'))).toBe('다른 계정으로 확인됐어요. 탈퇴하려는 계정으로 다시 확인해 주세요.');
  expect(deletionErrorMessage(new Error('Invalid login credentials'))).toBe('비밀번호가 맞지 않아요.');
  expect(deletionErrorMessage({ code: 'over_request_rate_limit', message: '' })).toBe('요청이 너무 많아요. 잠시 후 다시 시도해 주세요.');
  expect(deletionErrorMessage({ code: 'PGRST202', message: 'Could not find the function' })).toContain('서버에 이 기능이 아직');
  expect(deletionErrorMessage(new Error('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(deletionErrorMessage({ code: '42501', message: 'permission denied for function' })).toBe('로그인이 필요해요. 다시 로그인해 주세요.');
  expect(deletionErrorMessage({ code: 'XX000', message: 'boom' })).toBe('요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
});

test('the sign-in screen notice lasts 10 minutes, or until someone signs in', () => {
  leaveAuthNotice('탈퇴를 요청했어요.', 1_000);
  expect(pendingAuthNotice(1_000 + 599_999)).toBe('탈퇴를 요청했어요.');
  expect(pendingAuthNotice(1_000 + 600_000)).toBeUndefined();
  leaveAuthNotice('다시', 0);
  clearAuthNotice();
  expect(pendingAuthNotice(1)).toBeUndefined();
});
