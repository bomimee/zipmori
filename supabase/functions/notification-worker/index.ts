// Supabase Edge Function (Deno): run every minute with the `x-worker-secret` header (docs/NOTIFICATION_DB.md).
// Needs the NOTIFICATION_WORKER_SECRET function secret and, with Expo enhanced push security, EXPO_ACCESS_TOKEN;
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the Edge runtime. Logs counts only.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { expoPushService, runNotificationWorker } from './worker.mts';

const sameSecret = (given: string, expected: string) => {
  const [a, b] = [new TextEncoder().encode(given), new TextEncoder().encode(expected)];
  let difference = a.length ^ b.length;
  for (let i = 0; i < b.length; i += 1) difference |= (a[i] ?? 0) ^ b[i];
  return difference === 0;
};

Deno.serve(async (request) => {
  const secret = Deno.env.get('NOTIFICATION_WORKER_SECRET');
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret || !url || !serviceKey) return new Response('notification worker is not configured', { status: 503 });
  if (request.method !== 'POST' || !sameSecret(request.headers.get('x-worker-secret') ?? '', secret)) {
    return new Response('forbidden', { status: 403 });
  }
  const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const push = expoPushService(fetch, Deno.env.get('EXPO_ACCESS_TOKEN') || undefined);
  try {
    const summary = await runNotificationWorker(client, push);
    console.log('notification worker run', JSON.stringify(summary));
    return Response.json(summary);
  } catch (error) {
    console.error('notification worker failed:', error instanceof Error ? error.message : 'unknown error');
    return new Response('notification worker failed', { status: 500 });
  }
});
