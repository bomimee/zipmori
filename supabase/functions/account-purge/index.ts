// Supabase Edge Function (Deno): run once a day with the `x-purge-secret` header (S18-D, D-08).
// Needs the ACCOUNT_PURGE_SECRET function secret; SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the
// Edge runtime. Deployment and scheduling are in docs/ACCOUNT_DELETION.md and docs/RELEASE.md.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { runAccountPurge } from './purge.mts';

const sameSecret = (given: string, expected: string) => {
  const [a, b] = [new TextEncoder().encode(given), new TextEncoder().encode(expected)];
  let difference = a.length ^ b.length;
  for (let i = 0; i < b.length; i += 1) difference |= (a[i] ?? 0) ^ b[i];
  return difference === 0;
};

Deno.serve(async (request) => {
  const secret = Deno.env.get('ACCOUNT_PURGE_SECRET');
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret || !url || !serviceKey) return new Response('account purge is not configured', { status: 503 });
  if (request.method !== 'POST' || !sameSecret(request.headers.get('x-purge-secret') ?? '', secret)) {
    return new Response('forbidden', { status: 403 });
  }
  const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const summary = await runAccountPurge(client);
    if (summary.failures.length) console.error('account purge failures:', summary.failures.join('; '));
    return Response.json(summary, { status: summary.failures.length ? 500 : 200 });
  } catch (error) {
    console.error('account purge failed:', error instanceof Error ? error.message : 'unknown error');
    return new Response('account purge failed', { status: 500 });
  }
});
