import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';

// S18-D: SET003_BTN_Withdraw (D-08, user decision 2026-12-14). The request leaves every household at once and waits
// 30 days; signing in again within them can restore the account. Contract: docs/ACCOUNT_DELETION.md.
export const deletionWaitDays = 30;
export type AccountDeletion = { requested_at: string; purge_after: string; restorable: boolean };
export type DeletionRequest = { requested_at: string; purge_after: string };
export type RestoreResult = { cancelled: boolean; restored: string[]; skipped: string[] };

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** Whether the signed-in account is waiting to be deleted (null: it is not). */
export async function getAccountDeletion(): Promise<AccountDeletion | null> {
  const { data, error } = await requireSupabase().rpc('get_account_deletion');
  if (error) throw error;
  return ((data ?? []) as AccountDeletion[])[0] ?? null;
}

/** Refused with REAUTH_REQUIRED unless this account signed in within 10 minutes. Asking again returns the same dates. */
export async function requestAccountDeletion(requestId: string): Promise<DeletionRequest> {
  const { data, error } = await requireSupabase().rpc('request_account_deletion', { p_request_id: requestId });
  if (error) throw error;
  return data as DeletionRequest;
}

export async function cancelAccountDeletion(requestId: string): Promise<RestoreResult> {
  const { data, error } = await requireSupabase().rpc('cancel_account_deletion', { p_request_id: requestId });
  if (error) throw error;
  return data as RestoreResult;
}

/** The person proves it is them by signing in again with the password: a new sign-in time the server reads. */
export async function confirmWithPassword(email: string, password: string, userId: string): Promise<void> {
  const { data, error } = await requireSupabase().auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (data.user?.id !== userId) throw new Error('ACCOUNT_CHANGED');
}

/** TRANSFER_ADMIN_FIRST names the households (one per line) in PostgREST's `details`. */
export function householdsToHandOver(error: unknown): string[] {
  const details = typeof error === 'object' && error !== null && 'details' in error ? String(error.details ?? '') : '';
  return details.split('\n').map((name) => name.trim()).filter(Boolean);
}

export function deletionErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'REAUTH_REQUIRED') return '본인 확인이 필요해요. 다시 로그인해 확인해 주세요.';
  if (message === 'TRANSFER_ADMIN_FIRST') {
    const names = householdsToHandOver(error);
    return `관리자인 가족 공간에 다른 구성원이 있어요. 먼저 관리자를 넘겨 주세요.${names.length ? ` (${names.join(', ')})` : ''}`;
  }
  if (message === 'DELETION_IN_PROGRESS') return '복구 기간이 지나 계정을 삭제하고 있어요. 이 계정은 복구할 수 없어요.';
  if (message === 'ACCOUNT_CHANGED' || code === 'other_account') return '다른 계정으로 확인됐어요. 탈퇴하려는 계정으로 다시 확인해 주세요.';
  if (/invalid login credentials/i.test(message)) return '비밀번호가 맞지 않아요.';
  if (code === 'over_request_rate_limit' || /rate limit/i.test(message)) return '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.';
  if (code === '42501') return '로그인이 필요해요. 다시 로그인해 주세요.';
  return '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
