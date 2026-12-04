import { hasRecoveryUrlParams, isRecoveryUrl, parseRecoveryParams, parseRecoveryUrl, recoveryRedirectUrl } from '../recoveryLinks';

test('recovery callbacks support mobile schemes, Expo Go, web fragments and PKCE codes', () => {
  for (const base of ['zipmori://reset-password', 'zipmori:///reset-password', 'exp://192.0.2.1:8081/--/reset-password', 'https://example.com/reset-password']) {
    expect(isRecoveryUrl(base)).toBe(true);
    expect(parseRecoveryUrl(base + '#type=recovery&access_token=synthetic-access&refresh_token=synthetic-refresh')).toEqual({ kind: 'tokens', accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh' });
  }
  expect(parseRecoveryUrl('zipmori://reset-password?code=synthetic-code')).toEqual({ kind: 'code', code: 'synthetic-code' });
  expect(recoveryRedirectUrl()).toBe('zipmori://reset-password');
});

test('malformed, duplicate, mixed and non-recovery credentials are rejected', () => {
  for (const url of [
    'zipmori://invite?code=abc',
    'javascript:reset-password',
    'zipmori://reset-password',
    'zipmori://reset-password#type=signup&access_token=a&refresh_token=b',
    'zipmori://reset-password#type=recovery&access_token=a',
    'zipmori://reset-password?code=a&code=b',
    'zipmori://reset-password?code=a#code=a',
    'zipmori://reset-password?code=a#type=recovery&access_token=a&refresh_token=b',
    'zipmori://reset-password?error_code=otp_expired&error_description=private-details',
    'zipmori://reset-password?code=hello%20world',
  ]) expect(parseRecoveryUrl(url)).toEqual({ kind: 'invalid' });
  expect(parseRecoveryParams({ code: ['a', 'b'] })).toEqual({ kind: 'invalid' });
});

test('URL cleanup notifications differ from new credentials and explicit invalid callbacks', () => {
  expect(hasRecoveryUrlParams('http://localhost:8081/reset-password')).toBe(false);
  expect(hasRecoveryUrlParams('http://localhost:8081/reset-password?notification=cleaned')).toBe(false);
  expect(hasRecoveryUrlParams('zipmori://reset-password?code=next-code')).toBe(true);
  expect(hasRecoveryUrlParams('http://localhost:8081/reset-password#error_code=otp_expired')).toBe(true);
  expect(hasRecoveryUrlParams('http://localhost:8081/reset-password#access_token=')).toBe(true);
  expect(hasRecoveryUrlParams('http://localhost:8081/invite?code=other')).toBe(false);
});
