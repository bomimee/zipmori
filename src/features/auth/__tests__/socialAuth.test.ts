import type { User, UserIdentity } from '@supabase/supabase-js';
import { createURL } from 'expo-linking';
import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';
import {
  consentKey, enabledSocialProviders, linkedSocialProviders, linkSocial, needsSignupConsent, parseOAuthCallback, providerNickname,
  reauthenticateWithSocial, signInWithSocial,
  SocialAuthError, socialErrorMessage, socialPictureSources, socialPictures, socialProviderOf, unlinkSocial, type SocialDeps,
} from '../socialAuth';

// S18-C (D-03): Google, Kakao and Naver (`custom:naver`). The app client and the one-off PKCE client are fakes.
jest.mock('expo-linking', () => ({ createURL: jest.fn(() => 'zipmori://auth-callback') }));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn() }));
jest.mock('@/lib/supabase', () => ({
  createOAuthClient: jest.fn(),
  supabase: { auth: {
    signInWithOAuth: jest.fn(), linkIdentity: jest.fn(), setSession: jest.fn(), getSession: jest.fn(), refreshSession: jest.fn(),
    getUserIdentities: jest.fn(), unlinkIdentity: jest.fn(),
  } },
}));

const main = supabase!.auth as unknown as Record<string, jest.Mock>;
const issued = { access_token: 'new-access', refresh_token: 'new-refresh', user: { id: 'me' } };
const mine = { access_token: 'my-access', refresh_token: 'my-refresh', user: { id: 'me' } };

function oneOff() {
  return {
    signInWithOAuth: jest.fn().mockResolvedValue({ data: { url: 'https://abc.supabase.co/auth/v1/authorize?provider=x' }, error: null }),
    linkIdentity: jest.fn().mockResolvedValue({ data: { url: 'https://abc.supabase.co/auth/v1/user/identities/authorize' }, error: null }),
    exchangeCodeForSession: jest.fn().mockResolvedValue({ data: { session: issued }, error: null }),
    setSession: jest.fn().mockResolvedValue({ data: { session: mine }, error: null }),
    signOut: jest.fn().mockResolvedValue({ error: null }),
  };
}
function deps(returnUrl: string | null, client = oneOff()) {
  const openSession = jest.fn().mockResolvedValue(returnUrl ? { type: 'success', url: returnUrl } : { type: 'cancel' });
  return { client, openSession, value: { web: false, openSession, oauthClient: () => client as never } satisfies SocialDeps };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(createURL).mockReturnValue('zipmori://auth-callback');
  main.setSession.mockResolvedValue({ data: { session: issued }, error: null });
  main.getSession.mockResolvedValue({ data: { session: mine }, error: null });
  main.refreshSession.mockResolvedValue({ data: { session: mine }, error: null });
  main.signInWithOAuth.mockResolvedValue({ data: { url: 'https://abc.supabase.co/auth/v1/authorize' }, error: null });
  main.linkIdentity.mockResolvedValue({ data: { url: 'https://abc.supabase.co/auth/v1/user/identities/authorize' }, error: null });
  main.unlinkIdentity.mockResolvedValue({ data: {}, error: null });
});

test('only the providers this build switched on get a button, always in the same order', () => {
  expect(enabledSocialProviders(undefined)).toEqual([]);
  expect(enabledSocialProviders('')).toEqual([]);
  expect(enabledSocialProviders(' Naver, google ,apple')).toEqual(['google', 'naver']);
  expect(enabledSocialProviders('kakao,naver,google')).toEqual(['google', 'kakao', 'naver']);
  expect(socialProviderOf('custom:naver')).toBe('naver');
  expect(socialProviderOf('kakao')).toBe('kakao');
  expect(socialProviderOf('email')).toBeNull();
  expect(socialProviderOf('naver')).toBeNull();
});

test('only an account first made by a social login owes the agreements, until it records them', () => {
  const user = (provider: string | undefined, metadata: Record<string, unknown> = {}) => ({ app_metadata: { provider }, user_metadata: metadata }) as unknown as User;
  expect(needsSignupConsent(null)).toBe(false);
  expect(needsSignupConsent(user('email'))).toBe(false);
  expect(needsSignupConsent(user(undefined))).toBe(false);
  expect(needsSignupConsent(user('google'))).toBe(true);
  expect(needsSignupConsent(user('custom:naver', { name: '모리' }))).toBe(true);
  expect(needsSignupConsent(user('kakao', { [consentKey]: '2026-12-14T00:00:00Z' }))).toBe(false);
});

test('the starting nickname is the provider name, trimmed to 30 characters', () => {
  const user = (metadata: Record<string, unknown>) => ({ user_metadata: metadata }) as unknown as User;
  expect(providerNickname(user({ name: '  김모리 ' }))).toBe('김모리');
  expect(providerNickname(user({ name: ' ', nickname: '카카오닉' }))).toBe('카카오닉');
  expect(providerNickname(user({ full_name: '가'.repeat(40) }))).toBe('가'.repeat(30));
  expect(providerNickname(user({ name: 7 }))).toBe('');
  expect(providerNickname(null)).toBe('');
});

test('the return link gives a code, tokens, a cancellation or an error', () => {
  expect(parseOAuthCallback('zipmori://auth-callback?code=abc')).toEqual({ kind: 'code', code: 'abc' });
  expect(parseOAuthCallback('https://zipmori.example/auth-callback#access_token=a&refresh_token=r&type=bearer'))
    .toEqual({ kind: 'tokens', accessToken: 'a', refreshToken: 'r' });
  expect(parseOAuthCallback('zipmori://auth-callback?error=access_denied&error_description=cancelled')).toEqual({ kind: 'error', code: 'access_denied', cancelled: true });
  expect(parseOAuthCallback('zipmori://auth-callback#error=access_denied&error_code=signup_disabled')).toEqual({ kind: 'error', code: 'signup_disabled', cancelled: false });
  expect(parseOAuthCallback('zipmori://auth-callback?error=server_error&error_code=identity_already_exists&code=abc'))
    .toEqual({ kind: 'error', code: 'identity_already_exists', cancelled: false });
  expect(parseOAuthCallback('zipmori://auth-callback')).toEqual({ kind: 'invalid' });
  expect(parseOAuthCallback('zipmori://auth-callback?code=a%20b')).toEqual({ kind: 'invalid' });
  expect(parseOAuthCallback('not a url')).toEqual({ kind: 'invalid' });
});

test('a phone signs in through the browser sheet with PKCE and moves the session to the app client', async () => {
  const { client, openSession, value } = deps('zipmori://auth-callback?code=pkce-code');
  await expect(signInWithSocial('google', value)).resolves.toBe('done');
  expect(client.signInWithOAuth).toHaveBeenCalledWith({
    provider: 'google', options: { redirectTo: 'zipmori://auth-callback', skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
  });
  expect(openSession).toHaveBeenCalledWith('https://abc.supabase.co/auth/v1/authorize?provider=x', 'zipmori://auth-callback');
  expect(client.exchangeCodeForSession).toHaveBeenCalledWith('pkce-code');
  expect(main.setSession).toHaveBeenCalledWith({ access_token: 'new-access', refresh_token: 'new-refresh' });
  expect(main.signInWithOAuth).not.toHaveBeenCalled();

  const naver = deps('zipmori://auth-callback?code=n');
  await signInWithSocial('naver', naver.value);
  expect(naver.client.signInWithOAuth).toHaveBeenCalledWith({
    provider: 'custom:naver', options: { redirectTo: 'zipmori://auth-callback', skipBrowserRedirect: true, queryParams: undefined },
  });
});

test('closing the sheet or refusing consent changes nothing, and other failures are thrown', async () => {
  await expect(signInWithSocial('kakao', deps(null).value)).resolves.toBe('cancelled');
  await expect(signInWithSocial('kakao', deps('zipmori://auth-callback?error=access_denied').value)).resolves.toBe('cancelled');
  expect(main.setSession).not.toHaveBeenCalled();

  await expect(signInWithSocial('kakao', deps('zipmori://auth-callback?error=server_error&error_code=signup_disabled').value))
    .rejects.toEqual(new SocialAuthError('signup_disabled'));
  await expect(signInWithSocial('kakao', deps('zipmori://auth-callback').value)).rejects.toEqual(new SocialAuthError('invalid_callback'));
  const failing = oneOff();
  failing.exchangeCodeForSession.mockResolvedValue({ data: { session: null }, error: { message: 'invalid flow state' } });
  await expect(signInWithSocial('kakao', deps('zipmori://auth-callback?code=x', failing).value)).rejects.toEqual({ message: 'invalid flow state' });
  const disabled = oneOff();
  disabled.signInWithOAuth.mockResolvedValue({ data: { url: null }, error: { code: 'provider_disabled', message: 'disabled' } });
  await expect(signInWithSocial('kakao', deps('zipmori://auth-callback?code=x', disabled).value)).rejects.toMatchObject({ code: 'provider_disabled' });
  expect(main.setSession).not.toHaveBeenCalled();
});

test('a web page leaves for the provider and returns to /auth-callback', async () => {
  await expect(signInWithSocial('naver', { web: true })).resolves.toBe('redirected');
  expect(main.signInWithOAuth).toHaveBeenCalledWith({ provider: 'custom:naver', options: { redirectTo: 'zipmori://auth-callback', queryParams: undefined } });
  await expect(linkSocial('google', { web: true })).resolves.toBe('redirected');
  expect(main.linkIdentity).toHaveBeenCalledWith({
    provider: 'google', options: { redirectTo: 'zipmori://auth-callback?next=settings', queryParams: { prompt: 'select_account' } },
  });
});

test('linking borrows this device session, ends the extra session it gets back and refreshes this one', async () => {
  const { client, value } = deps('zipmori://auth-callback?code=link-code');
  await expect(linkSocial('kakao', value)).resolves.toBe('done');
  expect(client.setSession).toHaveBeenCalledWith({ access_token: 'my-access', refresh_token: 'my-refresh' });
  expect(client.linkIdentity).toHaveBeenCalledWith({ provider: 'kakao', options: { redirectTo: 'zipmori://auth-callback', skipBrowserRedirect: true, queryParams: undefined } });
  expect(client.exchangeCodeForSession).toHaveBeenCalledWith('link-code');
  expect(client.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(main.refreshSession).toHaveBeenCalled();
  expect(main.setSession).not.toHaveBeenCalled();
  // The extra session is ended only after it exists; this device's own is never signed out.
  expect(client.signOut.mock.invocationCallOrder[0]).toBeGreaterThan(client.exchangeCodeForSession.mock.invocationCallOrder[0]);
});

test('a cancelled or refused link signs nothing out, and linking needs a signed-in device', async () => {
  const cancelled = deps(null);
  await expect(linkSocial('naver', cancelled.value)).resolves.toBe('cancelled');
  expect(cancelled.client.signOut).not.toHaveBeenCalled();
  expect(main.refreshSession).not.toHaveBeenCalled();

  const taken = deps('zipmori://auth-callback?error=server_error&error_code=identity_already_exists');
  await expect(linkSocial('naver', taken.value)).rejects.toEqual(new SocialAuthError('identity_already_exists'));
  expect(taken.client.signOut).not.toHaveBeenCalled();

  main.getSession.mockResolvedValue({ data: { session: null }, error: null });
  const signedOut = deps('zipmori://auth-callback?code=x');
  await expect(linkSocial('naver', signedOut.value)).rejects.toEqual(new SocialAuthError('not_signed_in'));
  expect(signedOut.client.linkIdentity).not.toHaveBeenCalled();
});

test('unlinking removes the identity and refreshes the session; refusals are thrown', async () => {
  const identity = { identity_id: 'i1', provider: 'kakao' } as UserIdentity;
  await unlinkSocial(identity);
  expect(main.unlinkIdentity).toHaveBeenCalledWith(identity);
  expect(main.refreshSession).toHaveBeenCalled();
  main.refreshSession.mockClear();
  main.unlinkIdentity.mockResolvedValue({ data: null, error: { code: 'single_identity_not_deletable', message: 'User must have at least 2 identities' } });
  await expect(unlinkSocial(identity)).rejects.toMatchObject({ code: 'single_identity_not_deletable' });
  expect(main.refreshSession).not.toHaveBeenCalled();
});

test('errors become plain Korean guidance', () => {
  expect(socialErrorMessage(new SocialAuthError('identity_already_exists'))).toContain('이미 다른 집모리 계정에 연결');
  expect(socialErrorMessage({ code: 'manual_linking_disabled' })).toContain('로그인 연결을 쓸 수 없어요');
  expect(socialErrorMessage({ code: 'single_identity_not_deletable' })).toBe('마지막 남은 로그인 방법은 해제할 수 없어요.');
  expect(socialErrorMessage(new SocialAuthError('signup_disabled'))).toContain('새 계정을 만들 수 없어요');
  expect(socialErrorMessage({ code: 'email_exists' })).toContain('계정 설정에서 연결');
  expect(socialErrorMessage({ code: 'provider_disabled' })).toBe('이 로그인 방법은 아직 준비되지 않았어요.');
  expect(socialErrorMessage({ status: 429 })).toContain('요청이 너무 많아요');
  expect(socialErrorMessage(new Error('Network request failed'))).toContain('네트워크');
  expect(socialErrorMessage(new Error('Supabase is not configured'))).toBe('인증 서버 설정이 아직 준비되지 않았어요.');
  expect(socialErrorMessage(new SocialAuthError('invalid_callback'))).toBe('로그인하지 못했어요. 잠시 후 다시 시도해 주세요.');
});

// S18-D: proving it is you before withdrawing, for an account without a password.
test('signing in again asks the provider to log in again and must come back as the same account', async () => {
  const { client, openSession, value } = deps('zipmori://auth-callback?code=pkce-code');
  expect(await reauthenticateWithSocial('kakao', 'me', value)).toBe('done');
  expect(client.signInWithOAuth).toHaveBeenCalledWith({ provider: 'kakao', options: {
    redirectTo: 'zipmori://auth-callback', skipBrowserRedirect: true, queryParams: { prompt: 'login' } } });
  expect(openSession).toHaveBeenCalledTimes(1);
  expect(main.setSession).toHaveBeenCalledWith({ access_token: 'new-access', refresh_token: 'new-refresh' });

  const naver = deps('zipmori://auth-callback?code=pkce-code');
  await reauthenticateWithSocial('naver', 'me', naver.value);
  expect(naver.client.signInWithOAuth.mock.calls[0][0]).toMatchObject({ provider: 'custom:naver', options: { queryParams: { auth_type: 'reauthenticate' } } });
  const google = deps('zipmori://auth-callback?code=pkce-code');
  await reauthenticateWithSocial('google', 'me', google.value);
  expect(google.client.signInWithOAuth.mock.calls[0][0]).toMatchObject({ provider: 'google', options: { queryParams: { prompt: 'select_account' } } });
});

test('another account, a cancel or the web never replaces this device\'s session', async () => {
  const other = deps('zipmori://auth-callback?code=pkce-code');
  other.client.exchangeCodeForSession.mockResolvedValue({ data: { session: { ...issued, user: { id: 'someone-else' } } }, error: null });
  await expect(reauthenticateWithSocial('google', 'me', other.value)).rejects.toMatchObject({ code: 'other_account' });
  expect(other.client.signOut).toHaveBeenCalledWith({ scope: 'local' });

  const cancelled = deps(null);
  expect(await reauthenticateWithSocial('naver', 'me', cancelled.value)).toBe('cancelled');
  await expect(reauthenticateWithSocial('kakao', 'me', { web: true })).rejects.toMatchObject({ code: 'reauth_web_unsupported' });
  expect(main.setSession).not.toHaveBeenCalled();
});

test('the social logins an account has come from its app metadata, in the app\'s order', () => {
  const user = (providers: unknown) => ({ app_metadata: { providers } }) as unknown as User;
  expect(linkedSocialProviders(user(['email', 'custom:naver', 'google']))).toEqual(['google', 'naver']);
  expect(linkedSocialProviders(user(['email']))).toEqual([]);
  expect(linkedSocialProviders(user('kakao'))).toEqual([]);
  expect(linkedSocialProviders(null)).toEqual([]);
});

test('S18-K Kakao\'s photo server has no CORS header: its thumbnail server is the other place, first on the web', () => {
  const thumbnail = 'https://img1.kakaocdn.net/thumb/R640x640.q70/?fname=http%3A%2F%2Fk.kakaocdn.net%2Fdn%2Fa%2Fimg_640x640.jpg';
  try {
    for (const url of ['https://lh3.googleusercontent.com/a/x=s512-c', 'https://phinf.pstatic.net/me.jpg', 'https://img1.kakaocdn.net/x.jpg',
      'https://k.kakaocdn.net.evil.test/dn/a.jpg', 'https://evil.test/k.kakaocdn.net/dn/a.jpg']) {
      expect(socialPictureSources(url)).toEqual([url]);
    }
    const kakao = 'https://k.kakaocdn.net/dn/a/img_640x640.jpg';
    expect(socialPictureSources(kakao)).toEqual([kakao, thumbnail]);
    expect(socialPictureSources('http://k.kakaocdn.net/dn/a/img_640x640.jpg')).toEqual(['http://k.kakaocdn.net/dn/a/img_640x640.jpg', thumbnail]);
    jest.replaceProperty(Platform, 'OS', 'web');
    expect(socialPictureSources(kakao)).toEqual([thumbnail, kakao]);
  } finally {
    jest.restoreAllMocks();
  }
});

test('S18-J the social logins\' profile pictures: one per provider, https only, Kakao http upgraded, Google asked larger', () => {
  const identity = (provider: string, data: Record<string, unknown>) => ({ provider, identity_data: data }) as unknown as UserIdentity;
  expect(socialPictures([
    identity('email', { avatar_url: 'https://example.test/me.jpg' }),
    identity('custom:naver', { picture: 'https://phinf.pstatic.net/me.jpg' }),
    identity('kakao', { avatar_url: 'http://k.kakaocdn.net/dn/me.jpg', picture: 'https://other.test/x.jpg' }),
    identity('google', { avatar_url: '  ', picture: 'https://lh3.googleusercontent.com/a/abc=s96-c' }),
  ])).toEqual([
    { provider: 'google', name: 'Google', url: 'https://lh3.googleusercontent.com/a/abc=s512-c' },
    { provider: 'kakao', name: '카카오', url: 'https://k.kakaocdn.net/dn/me.jpg' },
    { provider: 'naver', name: '네이버', url: 'https://phinf.pstatic.net/me.jpg' },
  ]);
  expect(socialPictures([
    identity('kakao', {}), identity('google', { picture: 'javascript:alert(1)' }), identity('custom:naver', { picture: 'https:// bad' }),
    identity('apple', { picture: 'https://example.test/a.jpg' }), identity('kakao', { avatar_url: 42 }),
  ])).toEqual([]);
});
