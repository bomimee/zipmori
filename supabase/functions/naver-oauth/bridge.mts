// Naver login through a Supabase Auth custom OAuth2 provider (`custom:naver`, S18-C, D-03).
// Supabase's generic OAuth2 client reads the account id from a top-level `sub` and does not send `state` when it
// exchanges a code. Naver nests the id under `response.id` and wants the authorization `state` again at its token
// endpoint. This bridge serves the three provider URLs Supabase calls (authorize, token, userinfo) plus the
// callback Naver returns to, and fixes both differences. It keeps no state: the Naver code (with its state) and
// the Naver access token travel as short-lived sealed handles (AES-GCM). Kept free of imports so Node tests run it.

export type BridgeConfig = {
  clientId: string;
  clientSecret: string;
  key: CryptoKey;
  /** Public URL of this function, without a trailing slash. Naver's registered callback is `${bridgeUrl}/callback`. */
  bridgeUrl: string;
  /** Supabase Auth's OAuth callback (`<project>/auth/v1/callback`): the only place the bridge sends a browser back to. */
  authCallbackUrl: string;
};
export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;
type Handle = { k: 'code' | 'token'; v: string; s?: string; e: number };

export const NAVER_AUTHORIZE_URL = 'https://nid.naver.com/oauth2.0/authorize';
export const NAVER_TOKEN_URL = 'https://nid.naver.com/oauth2.0/token';
export const NAVER_PROFILE_URL = 'https://openapi.naver.com/v1/nid/me';
const CODE_LIFETIME = 300;
const TOKEN_LIFETIME = 600;
const MAX_STATE = 2048;
// Naver's re-login switches (`reauthenticate` asks for the password again); anything else is dropped.
const AUTH_TYPES = new Set(['reauthenticate', 'reprompt']);

const toBase64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function fromBase64(text: string): Uint8Array | null {
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** NAVER_BRIDGE_KEY: 32 random bytes, base64. */
export async function importBridgeKey(base64: string): Promise<CryptoKey> {
  const raw = fromBase64(base64.trim());
  if (!raw || raw.length !== 32) throw new Error('NAVER_BRIDGE_KEY must be 32 bytes in base64');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(key: CryptoKey, handle: Handle): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(handle))));
  const out = new Uint8Array(iv.length + sealed.length);
  out.set(iv);
  out.set(sealed, iv.length);
  return toBase64Url(out);
}

/** The handle's contents, or null when it is not ours, was changed, is of the other kind or has expired. */
export async function unseal(key: CryptoKey, kind: Handle['k'], text: string, now: number): Promise<Handle | null> {
  const bytes = text.length <= 8192 ? fromBase64(text) : null;
  if (!bytes || bytes.length < 29) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
    const handle = JSON.parse(new TextDecoder().decode(plain)) as Handle;
    return handle.k === kind && typeof handle.v === 'string' && handle.v && handle.e > now ? handle : null;
  } catch {
    return null;
  }
}

function sameText(given: string, expected: string) {
  const [a, b] = [new TextEncoder().encode(given), new TextEncoder().encode(expected)];
  let difference = a.length ^ b.length;
  for (let i = 0; i < b.length; i += 1) difference |= (a[i] ?? 0) ^ b[i];
  return difference === 0;
}

const noStore = { 'cache-control': 'no-store' };
const text = (status: number, body: string) => new Response(body, { status, headers: { ...noStore, 'content-type': 'text/plain; charset=utf-8' } });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...noStore, 'content-type': 'application/json' } });
const redirect = (url: URL) => new Response(null, { status: 302, headers: { ...noStore, location: url.toString() } });
const validState = (state: string | null): state is string => !!state && state.length <= MAX_STATE;

// Supabase → bridge → Naver. Only Supabase's own callback is accepted as the final destination.
function authorize(params: URLSearchParams, config: BridgeConfig) {
  const state = params.get('state');
  if (params.get('response_type') !== 'code' || params.get('client_id') !== config.clientId
    || params.get('redirect_uri') !== config.authCallbackUrl || !validState(state)) return text(400, 'invalid authorization request');
  const target = new URL(NAVER_AUTHORIZE_URL);
  target.search = new URLSearchParams({ response_type: 'code', client_id: config.clientId, redirect_uri: `${config.bridgeUrl}/callback`, state }).toString();
  const authType = params.get('auth_type');
  if (authType && AUTH_TYPES.has(authType)) target.searchParams.set('auth_type', authType);
  return redirect(target);
}

// Naver → bridge → Supabase: the Naver code goes on sealed with the state Naver will ask for again.
async function callback(params: URLSearchParams, config: BridgeConfig, now: number) {
  const state = params.get('state');
  if (!validState(state)) return text(400, 'invalid callback');
  const back = new URL(config.authCallbackUrl);
  back.searchParams.set('state', state);
  const code = params.get('code');
  if (code && code.length <= 2048) {
    back.searchParams.set('code', await seal(config.key, { k: 'code', v: code, s: state, e: now + CODE_LIFETIME }));
  } else {
    const cancelled = params.get('error') === 'access_denied';
    back.searchParams.set('error', cancelled ? 'access_denied' : 'server_error');
    back.searchParams.set('error_description', cancelled ? 'Naver login was cancelled' : 'Naver login failed');
  }
  return redirect(back);
}

// RFC 6749 2.3.1: Basic credentials are form-encoded before base64 (Go's oauth2 client, which Supabase Auth uses).
function basicCredentials(header: string | null) {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header ?? '');
  if (!match) return null;
  try {
    const decoded = atob(match[1]);
    const colon = decoded.indexOf(':');
    if (colon < 0) return null;
    const part = (value: string) => decodeURIComponent(value.replace(/\+/g, ' '));
    return { id: part(decoded.slice(0, colon)), secret: part(decoded.slice(colon + 1)) };
  } catch {
    return null;
  }
}

// Supabase's server → bridge → Naver. The access token handed back is a sealed handle, never Naver's own token.
async function token(request: Request, config: BridgeConfig, fetcher: Fetcher, now: number) {
  const form = new URLSearchParams(await request.text());
  const credentials = basicCredentials(request.headers.get('authorization'))
    ?? { id: form.get('client_id') ?? '', secret: form.get('client_secret') ?? '' };
  if (!sameText(credentials.id, config.clientId) || !sameText(credentials.secret, config.clientSecret)) return json(401, { error: 'invalid_client' });
  if (form.get('grant_type') !== 'authorization_code') return json(400, { error: 'unsupported_grant_type' });
  const redirectUri = form.get('redirect_uri');
  const code = await unseal(config.key, 'code', form.get('code') ?? '', now);
  if ((redirectUri && redirectUri !== config.authCallbackUrl) || !code) return json(400, { error: 'invalid_grant' });
  const response = await fetcher(NAVER_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', client_id: config.clientId, client_secret: config.clientSecret, code: code.v, state: code.s ?? '',
    }).toString(),
  });
  // Naver answers failures with HTTP 200 and an `error` field.
  const body = await response.json().catch(() => null) as { access_token?: unknown; expires_in?: unknown } | null;
  if (!response.ok || typeof body?.access_token !== 'string' || !body.access_token) return json(400, { error: 'invalid_grant' });
  const lifetime = Math.max(1, Math.min(TOKEN_LIFETIME, Number(body.expires_in) || TOKEN_LIFETIME));
  return json(200, {
    access_token: await seal(config.key, { k: 'token', v: body.access_token, e: now + lifetime }),
    token_type: 'bearer',
    expires_in: lifetime,
  });
}

const shortText = (value: unknown, limit: number) => (typeof value === 'string' && value.trim() && value.length <= limit ? value.trim() : undefined);

// Supabase's server → bridge → Naver: the profile reshaped to standard claims. The email is left out on purpose:
// Naver's address is a contact address, and an unverified email must not link this login to another account.
async function userinfo(request: Request, config: BridgeConfig, fetcher: Fetcher, now: number) {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const handle = bearer ? await unseal(config.key, 'token', bearer, now) : null;
  if (!handle) return json(401, { error: 'invalid_token' });
  const response = await fetcher(NAVER_PROFILE_URL, { headers: { authorization: `Bearer ${handle.v}` } });
  const body = await response.json().catch(() => null) as { resultcode?: unknown; response?: Record<string, unknown> } | null;
  const profile = response.ok && body?.resultcode === '00' ? body.response : undefined;
  const id = shortText(profile?.id, 255);
  if (!profile || !id) return json(401, { error: 'invalid_token' });
  const name = shortText(profile.nickname, 100) ?? shortText(profile.name, 100);
  const picture = shortText(profile.profile_image, 2048);
  return json(200, {
    sub: id,
    ...(name ? { name, nickname: name } : {}),
    ...(picture && picture.startsWith('https://') ? { picture } : {}),
  });
}

/** Routes by the last path segment: /authorize, /callback (GET); /token (POST); /userinfo (GET). */
export async function handleNaverOAuth(
  request: Request, config: BridgeConfig, fetcher: Fetcher, now: () => number = () => Math.floor(Date.now() / 1000),
): Promise<Response> {
  const url = new URL(request.url);
  const route = url.pathname.replace(/\/+$/, '').split('/').pop();
  try {
    if (route === 'authorize' && request.method === 'GET') return authorize(url.searchParams, config);
    if (route === 'callback' && request.method === 'GET') return await callback(url.searchParams, config, now());
    if (route === 'token' && request.method === 'POST') return await token(request, config, fetcher, now());
    if (route === 'userinfo' && request.method === 'GET') return await userinfo(request, config, fetcher, now());
    return text(404, 'not found');
  } catch {
    // Naver unreachable or an unreadable request. Nothing about the request is echoed or logged.
    return json(502, { error: 'temporarily_unavailable' });
  }
}
