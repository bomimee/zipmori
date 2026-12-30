// Supabase Edge Function (Deno): the app sends a photo of a receipt, and gets back what was bought (S24-J-B).
// Needs the ANTHROPIC_API_KEY function secret; RECEIPT_MODEL may name another model of reader.mts. SUPABASE_URL,
// SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by the Edge runtime. Deployed with
// verify_jwt=false: the database checks the login itself, before the photo is read, whichever key signed it
// (docs/FRIDGE_DB.md). The photo is passed on and kept nowhere.
import Anthropic from 'npm:@anthropic-ai/sdk@1.25.0';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { afterPhoto, answer, defaultModel, handleReceipt, isModel } from './reader.mts';

const stateless = { persistSession: false, autoRefreshToken: false };
// The platform ends a request that has not been answered after 150 seconds: give up before it, retries included.
const patienceMs = 130_000;

Deno.serve(async (request) => {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  const model = Deno.env.get('RECEIPT_MODEL') || defaultModel;
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  // A browser asks first whether it may call; that needs no settings.
  if (request.method !== 'OPTIONS' && (!apiKey || !isModel(model) || !url || !anonKey || !serviceKey)) {
    console.error('receipt reader is not configured');
    return afterPhoto(request, answer(503, { error: 'NOT_READY' }));
  }
  try {
    return await handleReceipt(request, {
      model: isModel(model) ? model : defaultModel,
      begin: (householdId) => createClient(url!, anonKey!, {
        auth: stateless, global: { headers: { Authorization: request.headers.get('authorization')! } },
      }).rpc('begin_receipt_read', { p_household_id: householdId }),
      release: (readId) => createClient(url!, serviceKey!, { auth: stateless }).rpc('release_receipt_read', { p_read_id: readId }),
      ask: (params) => new Anthropic({ apiKey }).beta.messages.create(params, { signal: AbortSignal.timeout(patienceMs) }),
      log: (line) => console.log(line),
    });
  } catch (error) {
    console.error('receipt reader failed:', error instanceof Error ? error.name : 'unknown error');
    return afterPhoto(request, answer(500, { error: 'RECEIPT_UNAVAILABLE' }));
  }
});
