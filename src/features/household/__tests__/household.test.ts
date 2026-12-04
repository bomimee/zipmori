import { getRandomBytesAsync, randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { createHousehold, createHouseholdRequestId, issueHouseholdInvite, joinHousehold, transferHouseholdAdmin } from '../household';
import { inviteJoinErrorMessage, isFinalInviteError } from '../inviteLinks';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(), getRandomBytesAsync: jest.fn() }));

test('transfer retries send the supplied UUID and version without regenerating either', async () => {
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: { version: 2 }, error: null } as never);
  const request = { requestId: 'request', householdId: 'home', userId: 'member', expectedVersion: 1 };
  await transferHouseholdAdmin(request);
  await transferHouseholdAdmin(request);
  expect(supabase!.rpc).toHaveBeenNthCalledWith(1, 'transfer_household_admin', {
    p_request_id: 'request', p_household_id: 'home', p_user_id: 'member', p_expected_version: 1,
  });
  expect(jest.mocked(supabase!.rpc).mock.calls[1]).toEqual(jest.mocked(supabase!.rpc).mock.calls[0]);
  expect(randomUUID).not.toHaveBeenCalled();
});

test('native requests and invite credentials use Expo crypto', async () => {
  jest.mocked(randomUUID).mockReturnValue('12345678-1234-4234-8234-123456789012');
  jest.mocked(getRandomBytesAsync).mockResolvedValue(Uint8Array.from({ length: 40 }, (_, index) => index));
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: { household_id: 'home' }, error: null } as never);
  expect(createHouseholdRequestId()).toBe('12345678-1234-4234-8234-123456789012');
  const invite = await issueHouseholdInvite('home');
  expect(getRandomBytesAsync).toHaveBeenCalledWith(40);
  expect(invite.token).toBe('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
  expect(invite.code).toBe('23456789');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('issue_household_invite_with_code', {
    p_request_id: '12345678-1234-4234-8234-123456789012', p_household_id: 'home',
    p_token: invite.token, p_code: invite.code,
  });
});

test('manual codes use the guarded RPC and turn committed denials into safe retry messages', async () => {
  jest.mocked(supabase!.rpc)
    .mockResolvedValueOnce({ data: { error_code: 'PT429', retry_after_seconds: 61 }, error: null } as never)
    .mockResolvedValueOnce({ data: { household_id: 'home', role: 'MEMBER' }, error: null } as never);
  const error = await joinHousehold(' abcd-2345 ', 'code-request').catch((value: unknown) => value);
  expect(error).toEqual({ code: 'PT429', retryAfterSeconds: 61 });
  expect(inviteJoinErrorMessage(error)).toBe('초대 코드 입력 시도가 너무 많아요. 약 2분 후 다시 시도해 주세요.');
  expect(isFinalInviteError(error)).toBe(false);
  expect(await joinHousehold('ABCD2345', 'code-request')).toEqual({ household_id: 'home', role: 'MEMBER' });
  expect(supabase!.rpc).toHaveBeenLastCalledWith('join_household_code', { p_request_id: 'code-request', p_code: 'ABCD2345' });
  expect(jest.mocked(supabase!.rpc).mock.calls.at(-2)).toEqual(jest.mocked(supabase!.rpc).mock.calls.at(-1));
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: { error_code: 'PT422' }, error: null } as never);
  await expect(joinHousehold('ABCD2345', 'code-request')).rejects.toMatchObject({ code: 'PT422' });
  expect(isFinalInviteError({ code: 'PT422' })).toBe(true);
});

test('join retries preserve the supplied request UUID for a consumed invite receipt', async () => {
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: { household_id: 'home', role: 'MEMBER' }, error: null } as never);
  await joinHousehold('a'.repeat(64), 'same-request');
  await joinHousehold('a'.repeat(64), 'same-request');
  expect(supabase!.rpc).toHaveBeenNthCalledWith(1, 'join_household', { p_request_id: 'same-request', p_token: 'a'.repeat(64) });
  expect(jest.mocked(supabase!.rpc).mock.calls[1]).toEqual(jest.mocked(supabase!.rpc).mock.calls[0]);
  expect(randomUUID).not.toHaveBeenCalled();
});

test('create retries preserve the supplied UUID and normalized name for the server receipt', async () => {
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: { household_id: 'home', version: 1 }, error: null } as never);
  await createHousehold(' 우리 가족 ', 'same-create');
  await createHousehold(' 우리 가족 ', 'same-create');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('create_household', { p_request_id: 'same-create', p_name: '우리 가족' });
  expect(jest.mocked(supabase!.rpc).mock.calls.at(-2)).toEqual(jest.mocked(supabase!.rpc).mock.calls.at(-1));
});
