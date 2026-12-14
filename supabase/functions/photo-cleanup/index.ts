// Supabase Edge Function (Deno): run on a schedule with the `x-cleanup-secret` header.
// Needs the PHOTO_CLEANUP_SECRET function secret; SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
// are provided by the Edge runtime. Deployment and scheduling are in docs/ITEM_DB.md.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { runPhotoCleanup } from './cleanup.mts';

const sameSecret = (given: string, expected: string) => {
  const [a, b] = [new TextEncoder().encode(given), new TextEncoder().encode(expected)];
  let difference = a.length ^ b.length;
  for (let i = 0; i < b.length; i += 1) difference |= (a[i] ?? 0) ^ b[i];
  return difference === 0;
};

Deno.serve(async (request) => {
  const secret = Deno.env.get('PHOTO_CLEANUP_SECRET');
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret || !url || !serviceKey) return new Response('photo cleanup is not configured', { status: 503 });
  if (request.method !== 'POST' || !sameSecret(request.headers.get('x-cleanup-secret') ?? '', secret)) {
    return new Response('forbidden', { status: 403 });
  }
  const client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    return Response.json(await runPhotoCleanup(client));
  } catch (error) {
    console.error('photo cleanup failed:', error instanceof Error ? error.message : 'unknown error');
    return new Response('photo cleanup failed', { status: 500 });
  }
});
