import { supabase } from '@/lib/supabase';
import { getRandomBytesAsync, randomUUID } from 'expo-crypto';
import { inviteCodeAlphabet, normalizeInviteCode } from './inviteLinks';
import { guardianRefusalMessage } from '@/features/guardian/refusals';
import { errorText } from '@/shared/errors';

// photo_path: COM002_GroupImage (S19-E); always listed by the server, optional for callers that only pass the rest.
export type Household = { id: string; name: string; version: number; photo_path?: string | null };
export type HouseholdMember = { household_id: string; user_id: string; role: 'ADMIN' | 'MEMBER'; joined_at: string };
export type HouseholdInvite = { household_id: string; invite_id: string; token: string; code: string; expires_at: string };
export type AdminTransferRequest = { requestId: string; householdId: string; userId: string; expectedVersion: number };
export type AdminTransferResult = { household_id: string; previous_admin_id: string; admin_id: string; version: number };

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export function householdErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  if (message === 'supabase is not configured' || (!supabase && !message && !code)) return '가족 공간 서버 설정이 아직 준비되지 않았어요.';
  if (code === '42501') return '이 작업을 수행할 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  if (code === 'PT403') return errorText(error) === 'GUARDIAN_CONSENT_REQUIRED'
    ? '만 14세 미만은 보호자 동의를 받은 뒤 가족 공간을 만들 수 있어요. 보호자가 만든 아이 초대로 먼저 참여해 주세요.'
    : guardianRefusalMessage(error) ?? '만 14세 미만 보호자 동의 규칙 때문에 처리하지 못했어요.';
  if (code === 'PT404') return '대상을 찾을 수 없거나 더 이상 접근할 수 없어요. 가족 정보를 새로 확인해 주세요.';
  if (code === 'PT409') return '가족 정보가 바뀌었거나 요청이 충돌했어요. 새로고침 후 다시 선택해 주세요.';
  if (code === 'PT422') return '가족 공간 정원이 가득 찼어요. 구성원을 확인해 주세요.';
  if (code === '22023') return '입력값과 선택한 구성원을 다시 확인해 주세요.';
  if (message.includes('pt404') || message.includes('not found')) return '초대 링크가 유효하지 않거나 만료됐어요.';
  if (message.includes('pt409') || message.includes('conflict')) return '이미 처리된 요청이에요. 가족 공간을 다시 확인해 주세요.';
  if (message.includes('42501') || message.includes('permission')) return '이 작업을 수행할 권한이 없어요.';
  if (message.includes('network') || message.includes('fetch')) return '네트워크를 확인하고 다시 시도해 주세요.';
  return '가족 공간 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

export function createHouseholdRequestId() {
  return randomUUID();
}

/** A link token (64 hex) and an 8-symbol code from one Expo Crypto draw (S05-F); also used by the S18-L child invite. */
export async function inviteCredentials() {
  const values = await getRandomBytesAsync(40);
  return {
    token: Array.from(values.slice(0, 32), (value) => value.toString(16).padStart(2, '0')).join(''),
    // 256 is divisible by 32, so each symbol has equal probability.
    code: Array.from(values.slice(32), (value) => inviteCodeAlphabet[value % 32]).join(''),
  };
}

export async function listHouseholds(): Promise<Household[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('households')
    .select('id,name,version,photo_path')
    .is('deleted_at', null)
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as Household[];
}

export async function createHousehold(name: string, requestId = createHouseholdRequestId()) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('create_household', {
    p_request_id: requestId,
    p_name: name.trim(),
  });
  if (error) throw error;
  return data as { household_id: string; version: number };
}

export async function joinHousehold(token: string, requestId = createHouseholdRequestId()) {
  const client = requireSupabase();
  const code = normalizeInviteCode(token);
  const { data, error } = code
    ? await client.rpc('join_household_code', { p_request_id: requestId, p_code: code })
    : await client.rpc('join_household', { p_request_id: requestId, p_token: token.trim() });
  if (error) throw error;
  // Expected code failures arrive as committed values, preserving server counters.
  if (data && typeof data === 'object' && 'error_code' in data) {
    // S18-L: a refusal by age or consent names its reason, as the link path's message does.
    throw { code: data.error_code, retryAfterSeconds: data.retry_after_seconds, ...(data.reason ? { message: data.reason } : {}) };
  }
  return data as { household_id: string; role: 'ADMIN' | 'MEMBER' };
}

export async function listHouseholdMembers(householdId: string): Promise<HouseholdMember[]> {
  const client = requireSupabase();
  const { data, error } = await client.from('household_memberships').select('household_id,user_id,role,joined_at').eq('household_id', householdId).is('removed_at', null).order('joined_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as HouseholdMember[];
}

export async function issueHouseholdInvite(householdId: string): Promise<HouseholdInvite> {
  const client = requireSupabase();
  const { token, code } = await inviteCredentials();
  const { data, error } = await client.rpc('issue_household_invite_with_code', { p_request_id: createHouseholdRequestId(), p_household_id: householdId, p_token: token, p_code: code });
  if (error) throw error;
  return { ...(data as Omit<HouseholdInvite, 'token' | 'code'>), token, code };
}

export async function renameHousehold(householdId: string, name: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('rename_household', { p_request_id: createHouseholdRequestId(), p_household_id: householdId, p_name: name.trim() });
  if (error) throw error;
  return data as { household_id: string; name: string; version: number };
}

export async function revokeHouseholdInvite(householdId: string, inviteId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('revoke_household_invite', { p_request_id: createHouseholdRequestId(), p_household_id: householdId, p_invite_id: inviteId });
  if (error) throw error;
  return data as { household_id: string; invite_id: string; revoked: boolean };
}

/** FAM002_BTN_RemoveMember: pass the confirmation's request ID so a retry after a lost reply gets the first receipt. */
export async function removeHouseholdMember(householdId: string, userId: string, requestId = createHouseholdRequestId()) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('remove_household_member', { p_request_id: requestId, p_household_id: householdId, p_user_id: userId });
  if (error) throw error;
  return data as { household_id: string; user_id: string; removed: boolean };
}

export async function transferHouseholdAdmin(request: AdminTransferRequest): Promise<AdminTransferResult> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('transfer_household_admin', {
    p_request_id: request.requestId,
    p_household_id: request.householdId,
    p_user_id: request.userId,
    p_expected_version: request.expectedVersion,
  });
  if (error) throw error;
  return data as AdminTransferResult;
}
