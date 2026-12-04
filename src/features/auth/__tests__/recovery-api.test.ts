import { requestRecoveryPassword } from '../passwordApi';
import { recoveryErrorMessage } from '../auth';

jest.mock('@/lib/supabase', () => ({ supabase: null }));
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('password updates use only the captured session token', async () => {
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'recovered-account' }) });
  await expect(requestRecoveryPassword('https://example.supabase.co', 'synthetic-publishable', 'synthetic-password', 'captured-token')).resolves.toBe('recovered-account');
  expect(globalThis.fetch).toHaveBeenCalledWith('https://example.supabase.co/auth/v1/user', {
    method: 'PUT',
    headers: { apikey: 'synthetic-publishable', Authorization: 'Bearer captured-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'synthetic-password' }),
  });
});

test('HTTP errors retain safe codes without exposing response details', async () => {
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 422, json: async () => ({ code: 'same_password', msg: 'private-provider-detail' }) });
  await expect(requestRecoveryPassword('https://example.supabase.co', 'synthetic-publishable', 'synthetic-password', 'captured-token')).rejects.toMatchObject({ code: 'same_password', status: 422 });
  expect(recoveryErrorMessage({ code: 'same_password' })).toBe('기존 비밀번호와 같아요. 다른 비밀번호를 입력해 주세요.');
  expect(recoveryErrorMessage({ code: 'weak_password' })).toContain('더 안전한 비밀번호');
  expect(recoveryErrorMessage({ code: 'session_expired' })).toContain('재설정 메일을 다시 요청');
  expect(recoveryErrorMessage({ message: 'private-provider-detail' })).not.toContain('private-provider-detail');
});

test('legacy HTTP errors preserve error_code alongside a numeric status code', async () => {
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 422, json: async () => ({ code: 422, error_code: 'same_password', msg: 'private-provider-detail' }) });
  const error = await requestRecoveryPassword('https://example.supabase.co', 'synthetic-publishable', 'synthetic-password', 'captured-token').catch((failure: unknown) => failure);
  expect(error).toMatchObject({ code: 'same_password', status: 422, message: 'Password update rejected' });
  expect(recoveryErrorMessage(error)).toBe('기존 비밀번호와 같아요. 다른 비밀번호를 입력해 주세요.');
});
