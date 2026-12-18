// S18-C: the Naver bridge behind the `custom:naver` Supabase Auth provider (supabase/functions/naver-oauth).
// Runs the pure handler with a fake Naver and checks every route, every refusal and that nothing Naver gives
// (the code, the access token, the email) leaves the bridge unsealed.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { test } from 'node:test';
import {
  NAVER_AUTHORIZE_URL, NAVER_PROFILE_URL, NAVER_TOKEN_URL, handleNaverOAuth, importBridgeKey, seal, unseal,
} from '../supabase/functions/naver-oauth/bridge.mts';

const project = 'https://abc.supabase.co';
const bridgeUrl = `${project}/functions/v1/naver-oauth`;
const authCallbackUrl = `${project}/auth/v1/callback`;
const keyText = Buffer.alloc(32, 7).toString('base64');
const config = { clientId: 'naver-client', clientSecret: 'naver-secret', key: await importBridgeKey(keyText), bridgeUrl, authCallbackUrl };
const NOW = 1_800_000_000;
const now = () => NOW;
const state = 'supabase-state.abc-123';

function fakeNaver({ token = { access_token: 'naver-access', refresh_token: 'naver-refresh', token_type: 'bearer', expires_in: '3600' }, profile } = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url, init });
    if (url === NAVER_TOKEN_URL) return Response.json(token);
    if (url === NAVER_PROFILE_URL) {
      return Response.json(profile ?? { resultcode: '00', message: 'success', response: { id: 'naver-id-1', nickname: '모리', email: 'mori@naver.com', profile_image: 'https://phinf.example/p.jpg' } });
    }
    throw new Error(`unexpected ${url}`);
  };
  return { calls, fetcher };
}
const get = (path, params = {}, headers = {}) => new Request(`${bridgeUrl}${path}?${new URLSearchParams(params)}`, { headers });
const post = (path, form, headers = {}) => new Request(`${bridgeUrl}${path}`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(form).toString(),
});
const run = (request, naver = fakeNaver()) => handleNaverOAuth(request, config, naver.fetcher, now);
const authorizeParams = { response_type: 'code', client_id: 'naver-client', redirect_uri: authCallbackUrl, state, scope: '' };

async function sealedCode(code = 'naver-code', codeState = state, expires = NOW + 300) {
  return seal(config.key, { k: 'code', v: code, s: codeState, e: expires });
}

test('the key must be 32 bytes, and handles open only with their own kind, unchanged and before they expire', async () => {
  await assert.rejects(importBridgeKey(Buffer.alloc(16).toString('base64')), /32 bytes/);
  await assert.rejects(importBridgeKey('not base64 at all!'), /32 bytes/);
  const handle = await seal(config.key, { k: 'code', v: 'x', s: 'y', e: NOW + 10 });
  assert.deepEqual(await unseal(config.key, 'code', handle, NOW), { k: 'code', v: 'x', s: 'y', e: NOW + 10 });
  assert.equal(await unseal(config.key, 'token', handle, NOW), null, 'a code handle is not a token');
  assert.equal(await unseal(config.key, 'code', handle, NOW + 10), null, 'expired');
  const changed = `${handle.slice(0, -2)}${handle.endsWith('AA') ? 'BB' : 'AA'}`;
  assert.equal(await unseal(config.key, 'code', changed, NOW), null, 'tampered');
  const otherKey = await importBridgeKey(Buffer.alloc(32, 9).toString('base64'));
  assert.equal(await unseal(otherKey, 'code', handle, NOW), null, 'another key');
  assert.equal(await unseal(config.key, 'code', 'short', NOW), null);
  assert.notEqual(await seal(config.key, { k: 'code', v: 'x', e: NOW + 10 }), await seal(config.key, { k: 'code', v: 'x', e: NOW + 10 }), 'fresh IV each time');
});

test('authorize sends the browser to Naver with the same state and the bridge callback, and refuses anything else', async () => {
  const response = await run(get('/authorize', { ...authorizeParams, auth_type: 'reauthenticate', code_challenge: 'c' }));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const target = new URL(response.headers.get('location'));
  assert.equal(`${target.origin}${target.pathname}`, NAVER_AUTHORIZE_URL);
  assert.deepEqual(Object.fromEntries(target.searchParams), {
    response_type: 'code', client_id: 'naver-client', redirect_uri: `${bridgeUrl}/callback`, state, auth_type: 'reauthenticate',
  });
  const unknownAuthType = new URL((await run(get('/authorize', { ...authorizeParams, auth_type: 'https://evil' }))).headers.get('location'));
  assert.equal(unknownAuthType.searchParams.get('auth_type'), null);

  for (const [name, change] of Object.entries({
    'another client': { client_id: 'other' },
    'another destination': { redirect_uri: 'https://evil.example/cb' },
    'token response type': { response_type: 'token' },
    'no state': { state: '' },
    'huge state': { state: 'x'.repeat(2049) },
  })) {
    const refused = await run(get('/authorize', { ...authorizeParams, ...change }));
    assert.equal(refused.status, 400, name);
    assert.equal(refused.headers.get('location'), null, name);
  }
});

test('callback returns to Supabase only, with the Naver code sealed together with its state', async () => {
  const response = await run(get('/callback', { code: 'naver-code', state }));
  assert.equal(response.status, 302);
  const back = new URL(response.headers.get('location'));
  assert.equal(`${back.origin}${back.pathname}`, authCallbackUrl);
  assert.equal(back.searchParams.get('state'), state);
  const code = back.searchParams.get('code');
  assert.ok(!code.includes('naver-code'), 'the Naver code is not visible');
  assert.deepEqual(await unseal(config.key, 'code', code, NOW), { k: 'code', v: 'naver-code', s: state, e: NOW + 300 });

  const cancelled = new URL((await run(get('/callback', { error: 'access_denied', error_description: 'Canceled By User', state }))).headers.get('location'));
  assert.deepEqual(Object.fromEntries(cancelled.searchParams), { state, error: 'access_denied', error_description: 'Naver login was cancelled' });
  const failed = new URL((await run(get('/callback', { error: '<script>', state }))).headers.get('location'));
  assert.equal(failed.searchParams.get('error'), 'server_error', 'Naver text is never echoed');
  assert.equal((await run(get('/callback', { code: 'naver-code' }))).status, 400, 'no state, no redirect');
});

test('token checks the client, exchanges the sealed code with its state, and hands back only a sealed token', async () => {
  const naver = fakeNaver();
  // The dashboard has no PKCE switch for a custom provider, so Supabase sends a code_verifier; Naver never sees it.
  const form = { grant_type: 'authorization_code', code: await sealedCode(), redirect_uri: authCallbackUrl, code_verifier: 'v' };
  const response = await run(post('/token', { ...form, client_id: 'naver-client', client_secret: 'naver-secret' }), naver);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ['access_token', 'expires_in', 'token_type'], 'no Naver refresh token');
  assert.equal(body.token_type, 'bearer');
  assert.equal(body.expires_in, 600, 'capped at ten minutes');
  assert.ok(!body.access_token.includes('naver-access'));
  assert.equal((await unseal(config.key, 'token', body.access_token, NOW)).v, 'naver-access');
  assert.equal(naver.calls.length, 1);
  assert.equal(naver.calls[0].init.method, 'POST');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(naver.calls[0].init.body)), {
    grant_type: 'authorization_code', client_id: 'naver-client', client_secret: 'naver-secret', code: 'naver-code', state,
  });

  // Go's oauth2 client may send the client in a Basic header, form-encoded first.
  const basic = `Basic ${Buffer.from('naver-client:naver-secret').toString('base64')}`;
  assert.equal((await run(post('/token', form, { authorization: basic }))).status, 200);
  const short = fakeNaver({ token: { access_token: 'a', expires_in: '120' } });
  assert.equal((await (await run(post('/token', form, { authorization: basic }), short)).json()).expires_in, 120);
});

test('token refuses a wrong client, grant, destination or code without calling Naver', async () => {
  const good = { grant_type: 'authorization_code', code: await sealedCode(), client_id: 'naver-client', client_secret: 'naver-secret' };
  const cases = {
    'wrong secret': [{ ...good, client_secret: 'guess' }, 401, 'invalid_client'],
    'wrong client': [{ ...good, client_id: 'other' }, 401, 'invalid_client'],
    'no client': [{ grant_type: 'authorization_code', code: good.code }, 401, 'invalid_client'],
    'refresh grant': [{ ...good, grant_type: 'refresh_token' }, 400, 'unsupported_grant_type'],
    'other destination': [{ ...good, redirect_uri: 'https://evil.example/cb' }, 400, 'invalid_grant'],
    'raw Naver code': [{ ...good, code: 'naver-code' }, 400, 'invalid_grant'],
    'expired code': [{ ...good, code: await sealedCode('c', state, NOW) }, 400, 'invalid_grant'],
    'token handle as code': [{ ...good, code: await seal(config.key, { k: 'token', v: 't', e: NOW + 60 }) }, 400, 'invalid_grant'],
  };
  for (const [name, [form, status, error]] of Object.entries(cases)) {
    const naver = fakeNaver();
    const response = await run(post('/token', form), naver);
    assert.equal(response.status, status, name);
    assert.equal((await response.json()).error, error, name);
    assert.equal(naver.calls.length, 0, `${name}: Naver not called`);
  }
  const badBasic = `Basic ${Buffer.from('naver-client:guess').toString('base64')}`;
  assert.equal((await run(post('/token', { grant_type: 'authorization_code', code: good.code }, { authorization: badBasic }))).status, 401);
});

test('token turns a Naver failure into invalid_grant and a network failure into 502, echoing nothing', async () => {
  const form = { grant_type: 'authorization_code', code: await sealedCode(), client_id: 'naver-client', client_secret: 'naver-secret' };
  const refused = fakeNaver({ token: { error: 'invalid_request', error_description: 'no valid data in session' } });
  const response = await run(post('/token', form), refused);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'invalid_grant' });
  const down = await handleNaverOAuth(post('/token', form), config, async () => { throw new Error('secret detail'); }, now);
  assert.equal(down.status, 502);
  assert.deepEqual(await down.json(), { error: 'temporarily_unavailable' });
});

test('userinfo opens the sealed token, asks Naver, and answers standard claims without the email', async () => {
  const handle = await seal(config.key, { k: 'token', v: 'naver-access', e: NOW + 60 });
  const naver = fakeNaver();
  const response = await run(get('/userinfo', {}, { authorization: `Bearer ${handle}` }), naver);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sub: 'naver-id-1', name: '모리', nickname: '모리', picture: 'https://phinf.example/p.jpg' });
  assert.equal(naver.calls[0].url, NAVER_PROFILE_URL);
  assert.equal(naver.calls[0].init.headers.authorization, 'Bearer naver-access');

  const nameOnly = fakeNaver({ profile: { resultcode: '00', response: { id: 'n2', name: '이름', profile_image: 'http://insecure/p.jpg' } } });
  assert.deepEqual(await (await run(get('/userinfo', {}, { authorization: `Bearer ${handle}` }), nameOnly)).json(), { sub: 'n2', name: '이름', nickname: '이름' });

  for (const [name, headers, profile] of [
    ['no token', {}, undefined],
    ['raw Naver token', { authorization: 'Bearer naver-access' }, undefined],
    ['code handle', { authorization: `Bearer ${await sealedCode()}` }, undefined],
    ['expired', { authorization: `Bearer ${await seal(config.key, { k: 'token', v: 't', e: NOW })}` }, undefined],
    ['Naver refuses', { authorization: `Bearer ${handle}` }, { resultcode: '024', message: 'Authentication failed' }],
    ['Naver refuses but sends a body', { authorization: `Bearer ${handle}` }, { resultcode: '024', message: 'Authentication failed', response: { id: 'stale' } }],
    ['no id', { authorization: `Bearer ${handle}` }, { resultcode: '00', response: { nickname: 'x' } }],
  ]) {
    const refused = await run(get('/userinfo', {}, headers), fakeNaver({ profile }));
    assert.equal(refused.status, 401, name);
    assert.deepEqual(await refused.json(), { error: 'invalid_token' }, name);
  }
});

test('unknown routes and methods are 404', async () => {
  assert.equal((await run(get('/'))).status, 404);
  assert.equal((await run(get('/token'))).status, 404, 'token is POST only');
  assert.equal((await run(post('/authorize', {}))).status, 404);
  assert.equal((await run(new Request(`${bridgeUrl}/userinfo/`, { headers: {} }))).status, 401, 'a trailing slash still routes');
});
