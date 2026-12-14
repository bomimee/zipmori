// Supabase Edge Function (Deno): the Naver side of the `custom:naver` Auth provider (docs/SOCIAL_AUTH.md).
// Needs the NAVER_CLIENT_ID, NAVER_CLIENT_SECRET and NAVER_BRIDGE_KEY function secrets; SUPABASE_URL is provided by
// the Edge runtime. Deployed with verify_jwt=false: browsers and Supabase Auth call it without a user JWT, and each
// route checks what it needs instead (the Supabase callback, the client secret or a sealed handle). Logs nothing.
import { handleNaverOAuth, importBridgeKey, type BridgeConfig } from './bridge.mts';

let config: Promise<BridgeConfig> | null = null;

function loadConfig(): Promise<BridgeConfig> | null {
  const clientId = Deno.env.get('NAVER_CLIENT_ID');
  const clientSecret = Deno.env.get('NAVER_CLIENT_SECRET');
  const key = Deno.env.get('NAVER_BRIDGE_KEY');
  const url = Deno.env.get('SUPABASE_URL');
  if (!clientId || !clientSecret || !key || !url) return null;
  const base = url.replace(/\/+$/, '');
  config ??= importBridgeKey(key).then((cryptoKey) => ({
    clientId, clientSecret, key: cryptoKey,
    bridgeUrl: `${base}/functions/v1/naver-oauth`,
    authCallbackUrl: `${base}/auth/v1/callback`,
  }));
  return config;
}

Deno.serve(async (request) => {
  const pending = loadConfig();
  if (!pending) return new Response('naver login is not configured', { status: 503 });
  try {
    return await handleNaverOAuth(request, await pending, fetch);
  } catch {
    config = null;
    return new Response('naver login is not configured', { status: 503 });
  }
});
