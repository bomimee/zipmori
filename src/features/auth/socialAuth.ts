import { Platform } from 'react-native';
import { createURL } from 'expo-linking';
import { openAuthSessionAsync } from 'expo-web-browser';
import type { Session, User, UserIdentity } from '@supabase/supabase-js';
import { createOAuthClient, supabase } from '@/lib/supabase';

// S18-C (D-03, user decision 2026-12-14): Google, Kakao and Naver next to email. Google and Kakao are Supabase Auth
// providers; Naver is the custom provider `custom:naver` behind the naver-oauth bridge (docs/SOCIAL_AUTH.md).
export type SocialProvider = 'google' | 'kakao' | 'naver';
export const socialProviders: Record<SocialProvider, { name: string; provider: 'google' | 'kakao' | 'custom:naver' }> = {
  google: { name: 'Google', provider: 'google' },
  kakao: { name: '카카오', provider: 'kakao' },
  naver: { name: '네이버', provider: 'custom:naver' },
};
const order: SocialProvider[] = ['google', 'kakao', 'naver'];

/** The time the account agreed to the terms and privacy notice (COM001_TermsAgree·PrivacyAgree), in user metadata. */
export const consentKey = 'zipmori_terms_agreed_at';

/**
 * EXPO_PUBLIC_AUTH_PROVIDERS lists the providers switched on in this environment's Supabase Auth, e.g.
 * `google,kakao,naver`. Buttons appear only for those, so no button leads to a provider that is not set up.
 */
export function enabledSocialProviders(value: string | undefined = process.env.EXPO_PUBLIC_AUTH_PROVIDERS): SocialProvider[] {
  const wanted = new Set((value ?? '').split(',').map((part) => part.trim().toLowerCase()));
  return order.filter((id) => wanted.has(id));
}

/** The app's name for an identity's provider; null for email and anything unknown. */
export function socialProviderOf(provider: string): SocialProvider | null {
  return order.find((id) => socialProviders[id].provider === provider) ?? null;
}

/**
 * An account first made with a social login has not seen the sign-up form, so it still owes a nickname and the two
 * agreements. Accounts made with email agreed on the form (older ones too), so only `provider` other than email counts.
 */
export function needsSignupConsent(user: User | null | undefined): boolean {
  const provider = user?.app_metadata?.provider;
  return !!user && typeof provider === 'string' && provider !== 'email' && !user.user_metadata?.[consentKey];
}

/** The provider's name for the account, as a starting nickname (Google `name`, Kakao `nickname`, Naver `name`). */
export function providerNickname(user: User | null | undefined): string {
  const metadata = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const found = ['name', 'full_name', 'nickname', 'user_name', 'preferred_username']
    .map((key) => metadata[key]).find((value): value is string => typeof value === 'string' && !!value.trim());
  return found ? [...found.trim()].slice(0, 30).join('') : '';
}

export function oauthRedirectUrl(): string {
  if (typeof window !== 'undefined' && window.location && /^https?:$/.test(window.location.protocol)) return `${window.location.origin}/auth-callback`;
  return createURL('auth-callback');
}

export type OAuthCallback =
  | { kind: 'code'; code: string }
  | { kind: 'tokens'; accessToken: string; refreshToken: string }
  | { kind: 'error'; cancelled: boolean; code: string }
  | { kind: 'invalid' };

/** Reads Supabase's return link: a PKCE `code`, session tokens in the fragment, or an error in either part. */
export function parseOAuthCallback(value: string): OAuthCallback {
  let url: URL;
  try { url = new URL(value); } catch { return { kind: 'invalid' }; }
  const params = new URLSearchParams(url.search);
  new URLSearchParams(url.hash.replace(/^#/, '')).forEach((item, key) => { if (!params.has(key)) params.set(key, item); });
  const error = params.get('error');
  const errorCode = params.get('error_code');
  if (error || errorCode) {
    // The person closing or refusing the provider's page is `access_denied` with no more specific code
    // (a refusal by Supabase itself, such as signup_disabled, carries its own error_code).
    const cancelled = error === 'access_denied' && (!errorCode || errorCode === 'access_denied');
    return { kind: 'error', code: errorCode ?? error ?? 'unknown', cancelled };
  }
  const valid = (text: string | null): text is string => !!text && text.length <= 16_384 && !/\s/.test(text);
  const code = params.get('code');
  if (valid(code)) return { kind: 'code', code };
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (valid(accessToken) && valid(refreshToken)) return { kind: 'tokens', accessToken, refreshToken };
  return { kind: 'invalid' };
}

/** A failure Supabase reported on the return link, by its error code. */
export class SocialAuthError extends Error {
  constructor(readonly code: string) {
    super(`social auth: ${code}`);
    this.name = 'SocialAuthError';
  }
}

export type SocialResult = 'done' | 'cancelled' | 'redirected';
type AuthClient = ReturnType<typeof createOAuthClient>;
export type SocialDeps = {
  openSession?: (url: string, redirectUrl: string) => Promise<{ type: string; url?: string }>;
  oauthClient?: () => AuthClient;
  /** A web page leaves for the provider and comes back to /auth-callback, where the app client reads the session. */
  web?: boolean;
};

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

// Google shows its account chooser, so a shared phone can pick a different Google account.
const providerParams = (id: SocialProvider): Record<string, string> | undefined => (id === 'google' ? { prompt: 'select_account' } : undefined);

/** Opens the provider in the system browser sheet and returns the session it ends with, or null when cancelled. */
async function finishInBrowser(auth: AuthClient, url: string, redirectTo: string, openSession: NonNullable<SocialDeps['openSession']>) {
  const result = await openSession(url, redirectTo);
  if (result.type !== 'success' || !result.url) return null;
  const callback = parseOAuthCallback(result.url);
  if (callback.kind === 'error') {
    if (callback.cancelled) return null;
    throw new SocialAuthError(callback.code);
  }
  if (callback.kind === 'invalid') throw new SocialAuthError('invalid_callback');
  const { data, error } = callback.kind === 'code'
    ? await auth.exchangeCodeForSession(callback.code)
    : await auth.setSession({ access_token: callback.accessToken, refresh_token: callback.refreshToken });
  if (error) throw error;
  if (!data.session) throw new SocialAuthError('invalid_callback');
  return data.session as Session;
}

/** COM001_BTN_Social: sign in (or sign up) with a provider. */
export async function signInWithSocial(id: SocialProvider, deps: SocialDeps = {}): Promise<SocialResult> {
  const main = requireSupabase();
  const { provider } = socialProviders[id];
  const redirectTo = oauthRedirectUrl();
  if (deps.web ?? Platform.OS === 'web') {
    const { error } = await main.auth.signInWithOAuth({ provider, options: { redirectTo, queryParams: providerParams(id) } });
    if (error) throw error;
    return 'redirected';
  }
  const auth = (deps.oauthClient ?? createOAuthClient)();
  const { data, error } = await auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: true, queryParams: providerParams(id) } });
  if (error) throw error;
  if (!data.url) throw new SocialAuthError('invalid_callback');
  const session = await finishInBrowser(auth, data.url, redirectTo, deps.openSession ?? openAuthSessionAsync);
  if (!session) return 'cancelled';
  const moved = await main.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  if (moved.error) throw moved.error;
  return 'done';
}

// Asking the provider to sign in again rather than reuse its session (Naver through the bridge, docs/SOCIAL_AUTH.md).
const reauthParams = (id: SocialProvider): Record<string, string> =>
  id === 'google' ? { prompt: 'select_account' } : id === 'kakao' ? { prompt: 'login' } : { auth_type: 'reauthenticate' };

/**
 * S18-D: proving it is you before withdrawing, for an account without a password. A new sign-in with the provider
 * (its time goes into the token the server checks) that must come back as the same account; anything else is
 * signed out of the one-off client and refused, and this device keeps its session. Native only: on the web the
 * page would leave the app, so the screen asks to sign out and in again instead.
 */
export async function reauthenticateWithSocial(id: SocialProvider, userId: string, deps: SocialDeps = {}): Promise<'done' | 'cancelled'> {
  const main = requireSupabase();
  if (deps.web ?? Platform.OS === 'web') throw new SocialAuthError('reauth_web_unsupported');
  const { provider } = socialProviders[id];
  const redirectTo = oauthRedirectUrl();
  const auth = (deps.oauthClient ?? createOAuthClient)();
  const { data, error } = await auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: true, queryParams: reauthParams(id) } });
  if (error) throw error;
  if (!data.url) throw new SocialAuthError('invalid_callback');
  const session = await finishInBrowser(auth, data.url, redirectTo, deps.openSession ?? openAuthSessionAsync);
  if (!session) return 'cancelled';
  if (session.user.id !== userId) {
    await auth.signOut({ scope: 'local' }).catch(() => undefined);
    throw new SocialAuthError('other_account');
  }
  const moved = await main.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  if (moved.error) throw moved.error;
  return 'done';
}

/** The social providers this account signed in with, in the app's order (from the session's app metadata). */
export function linkedSocialProviders(user: User | null | undefined): SocialProvider[] {
  const providers = user?.app_metadata?.providers;
  const names = Array.isArray(providers) ? providers.filter((value): value is string => typeof value === 'string') : [];
  return order.filter((id) => names.includes(socialProviders[id].provider));
}

export type SocialPicture = { provider: SocialProvider; name: string; url: string };

/**
 * S18-J: the profile pictures the linked social logins gave, one per provider, as https addresses (Google `picture`,
 * Kakao `avatar_url`, Naver's `picture` through the bridge). Kakao may give http; its image server answers on https.
 * Google's small 96px picture is asked for at 512px.
 */
export function socialPictures(identities: readonly UserIdentity[]): SocialPicture[] {
  const found = new Map<SocialProvider, string>();
  for (const identity of identities) {
    const provider = socialProviderOf(identity.provider);
    if (!provider || found.has(provider)) continue;
    const data = (identity.identity_data ?? {}) as Record<string, unknown>;
    const value = [data.avatar_url, data.picture].find((item): item is string => typeof item === 'string' && !!item.trim());
    if (!value) continue;
    let url = value.trim().replace(/^http:\/\//i, 'https://');
    if (!/^https:\/\/[^\s/?#]+\/\S*$/i.test(url)) continue;
    if (/^https:\/\/lh3\.googleusercontent\.com\//i.test(url)) url = url.replace(/=s\d+(-c)?$/, '=s512-c');
    found.set(provider, url);
  }
  return order.flatMap((id) => {
    const url = found.get(id);
    return url ? [{ provider: id, name: socialProviders[id].name, url }] : [];
  });
}

/**
 * S18-K: where to read a social picture from, in order. Kakao's photo server (`k.kakaocdn.net`) sends no CORS header,
 * so a browser cannot read it; Kakao's thumbnail server sends the same picture (at most 640px) with one. The web tries
 * the thumbnail first, the app the original (the app has no CORS) and the thumbnail only if that fails.
 */
export function socialPictureSources(url: string): string[] {
  const kakao = /^https?:\/\/k\.kakaocdn\.net(\/\S*)$/i.exec(url);
  if (!kakao) return [url];
  const thumbnail = `https://img1.kakaocdn.net/thumb/R640x640.q70/?fname=${encodeURIComponent(`http://k.kakaocdn.net${kakao[1]}`)}`;
  return Platform.OS === 'web' ? [thumbnail, url] : [url, thumbnail];
}

/** The ways this account can sign in (email and social), from Auth itself. */
export async function listIdentities(): Promise<UserIdentity[]> {
  const { data, error } = await requireSupabase().auth.getUserIdentities();
  if (error) throw error;
  return data?.identities ?? [];
}

/**
 * Adds a provider to the signed-in account (Supabase manual linking). The link comes back with a second session for
 * the same account: it is ended at once, and this device keeps its own session, refreshed to carry the new provider.
 */
export async function linkSocial(id: SocialProvider, deps: SocialDeps = {}): Promise<SocialResult> {
  const main = requireSupabase();
  const { provider } = socialProviders[id];
  // A fresh access token first, so the one-off client below never has to refresh (and rotate) this device's token.
  const current = await main.auth.getSession();
  if (current.error) throw current.error;
  if (!current.data.session) throw new SocialAuthError('not_signed_in');
  const redirectTo = oauthRedirectUrl();
  if (deps.web ?? Platform.OS === 'web') {
    const { error } = await main.auth.linkIdentity({ provider, options: { redirectTo: `${redirectTo}?next=settings`, queryParams: providerParams(id) } });
    if (error) throw error;
    return 'redirected';
  }
  const auth = (deps.oauthClient ?? createOAuthClient)();
  const borrowed = await auth.setSession({ access_token: current.data.session.access_token, refresh_token: current.data.session.refresh_token });
  if (borrowed.error) throw borrowed.error;
  const { data, error } = await auth.linkIdentity({ provider, options: { redirectTo, skipBrowserRedirect: true, queryParams: providerParams(id) } });
  if (error) throw error;
  if (!data.url) throw new SocialAuthError('invalid_callback');
  const session = await finishInBrowser(auth, data.url, redirectTo, deps.openSession ?? openAuthSessionAsync);
  if (!session) return 'cancelled';
  await auth.signOut({ scope: 'local' }).catch(() => undefined);
  const refreshed = await main.auth.refreshSession();
  if (refreshed.error) throw refreshed.error;
  return 'done';
}

/** Removes a social login from the account. Auth refuses to remove the last one. */
export async function unlinkSocial(identity: UserIdentity): Promise<void> {
  const main = requireSupabase();
  const { error } = await main.auth.unlinkIdentity(identity);
  if (error) throw error;
  const refreshed = await main.auth.refreshSession();
  if (refreshed.error) throw refreshed.error;
}

export function socialErrorMessage(error: unknown): string {
  const detail = error as { code?: string; message?: string; status?: number } | null;
  const code = detail?.code ?? '';
  const message = (detail?.message ?? '').toLowerCase();
  if (message.includes('not configured')) return '인증 서버 설정이 아직 준비되지 않았어요.';
  if (code === 'identity_already_exists' || message.includes('already linked')) return '이 로그인은 이미 다른 집모리 계정에 연결돼 있어요. 그 계정으로 로그인해 주세요.';
  if (code === 'manual_linking_disabled' || message.includes('manual linking')) return '이 환경에서는 아직 로그인 연결을 쓸 수 없어요.';
  if (code === 'single_identity_not_deletable' || message.includes('at least 2 identities')) return '마지막 남은 로그인 방법은 해제할 수 없어요.';
  if (code === 'identity_not_found') return '이미 해제된 로그인이에요. 화면을 새로 확인해 주세요.';
  if (code === 'signup_disabled') return '지금은 새 계정을 만들 수 없어요. 이미 있는 계정으로 로그인해 주세요.';
  if (code === 'email_exists' || code === 'user_already_exists') return '같은 이메일로 가입한 계정이 있어요. 이메일로 로그인한 뒤 계정 설정에서 연결해 주세요.';
  if (code === 'provider_disabled' || code === 'validation_failed' || message.includes('provider is not enabled') || message.includes('unsupported provider')) return '이 로그인 방법은 아직 준비되지 않았어요.';
  if (code === 'over_request_rate_limit' || detail?.status === 429) return '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.';
  if (message.includes('network') || message.includes('fetch')) return '네트워크를 확인하고 다시 시도해 주세요.';
  return '로그인하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
