import { createURL } from 'expo-linking';
import type { Session } from '@supabase/supabase-js';
import { releaseDevicePush } from '@/features/notifications/devicePush';
import { supabase, updateRecoveryPassword } from '@/lib/supabase';
import { recoveryRedirectUrl, type RecoveryCallback } from './recoveryLinks';
import { consentKey } from './socialAuth';

export type AuthMode = 'login' | 'signup' | 'reset';

// COM-001 (S19-B): the original sign-up rules. Login still accepts any saved password, so older accounts keep working.
export const emailMaxLength = 254;
export const passwordMinLength = 10;
export const passwordMaxLength = 128;
export const passwordRule = `비밀번호는 ${passwordMinLength}~${passwordMaxLength}자로 입력해 주세요.`;

/** COM001_Email: at most 254 characters, no spaces, name@domain.tld. */
export function validateEmail(value: string) {
  const email = value.trim();
  return email.length <= emailMaxLength && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? undefined : '이메일을 확인해 주세요.';
}

/** COM001_Password at sign-up, and a new password after recovery: 10~128 characters. */
export function validateNewPassword(password: string) {
  const length = [...password].length;
  return length >= passwordMinLength && length <= passwordMaxLength ? undefined : passwordRule;
}

export function authErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (message === 'supabase is not configured' || (!supabase && !message)) return '인증 서버 설정이 아직 준비되지 않았어요.';
  if (message.includes('invalid login credentials')) return '이메일 또는 비밀번호를 확인해 주세요.';
  if (message.includes('already registered') || message.includes('user already registered')) return '이미 가입된 이메일이에요. 로그인해 주세요.';
  if (message.includes('password')) return `사용할 수 없는 비밀번호예요. ${passwordRule}`;
  if (message.includes('rate limit')) return '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.';
  if (message.includes('network') || message.includes('fetch')) return '네트워크를 확인하고 다시 시도해 주세요.';
  return '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

export async function signIn(email: string, password: string) {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase.auth.signInWithPassword({ email: email.trim(), password });
}

export async function signUp(email: string, password: string, displayName: string) {
  if (!supabase) throw new Error('Supabase is not configured');
  // The form checked both agreements; the time goes with the account (the same key a social sign-up sets).
  return supabase.auth.signUp({ email: email.trim(), password, options: { data: { display_name: displayName.trim(), [consentKey]: new Date().toISOString() } } });
}

export async function sendPasswordReset(email: string) {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: recoveryRedirectUrl(createURL('reset-password')) });
}

export async function openRecoverySession(callback: RecoveryCallback): Promise<string> {
  if (!supabase) throw new Error('Supabase is not configured');
  if (callback.kind === 'invalid') throw new Error('Invalid recovery link');
  const { data, error } = callback.kind === 'code'
    ? await supabase.auth.exchangeCodeForSession(callback.code)
    : await supabase.auth.setSession({ access_token: callback.accessToken, refresh_token: callback.refreshToken });
  if (error) throw error;
  if (!data.session) throw new Error('Invalid recovery session');
  const verified = await supabase.auth.getUser();
  if (verified.error) throw verified.error;
  if (!verified.data.user || verified.data.user.id !== data.session.user.id) throw new Error('Invalid recovery session');
  return verified.data.user.id;
}

export async function saveRecoveredPassword(password: string, userId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured');
  // Recheck immediately before the command: an account switch must never target a different user.
  const current = await supabase.auth.getSession();
  if (current.error) throw current.error;
  if (!current.data.session || current.data.session.user.id !== userId) throw new Error('Recovery session changed');
  const updatedId = await updateRecoveryPassword(password, current.data.session.access_token);
  if (updatedId !== userId) throw new Error('Recovery session changed');
}

export async function closeRecoverySession(userId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured');
  const current = await supabase.auth.getSession();
  if (current.error) throw current.error;
  if (!current.data.session) return;
  if (current.data.session.user.id !== userId) throw new Error('Recovery session changed');
  let failure: unknown;
  try {
    // This SDK removes the local session before attempting server revocation.
    // Do not sign out the user's other devices just to finish password recovery.
    const result = await supabase.auth.signOut({ scope: 'local' });
    failure = result.error;
  } catch (error) { failure = error; }
  const remaining = await supabase.auth.getSession();
  if (remaining.error) throw remaining.error;
  // A server/network error is safe to leave behind only after local removal is confirmed.
  if (remaining.data.session) throw failure ?? new Error('Recovery session was not cleared');
}

/**
 * Sign-out on this device (the S18 screen calls it). This device stops receiving the account's pushes first,
 * while the session can still tell the server (S17-C); other devices stay signed in. `pushReleased` is false
 * when the server could not be told, so the screen can say pushes may still arrive until the next sign-in.
 */
export async function signOutOfDevice(): Promise<{ pushReleased: boolean }> {
  if (!supabase) throw new Error('Supabase is not configured');
  const pushReleased = await releaseDevicePush().catch(() => false);
  let failure: unknown;
  try {
    failure = (await supabase.auth.signOut({ scope: 'local' })).error;
  } catch (error) { failure = error; }
  const remaining = await supabase.auth.getSession();
  if (remaining.error) throw remaining.error;
  if (remaining.data.session) throw failure ?? new Error('Session was not cleared');
  return { pushReleased };
}

/**
 * After withdrawing (S18-D): every device's session ends, not just this one. The request already forgot the account's
 * push devices on the server; this device also drops its kept token. Fails only if this device stays signed in.
 */
export async function signOutEverywhere(): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured');
  await releaseDevicePush().catch(() => false);
  let failure: unknown;
  try {
    failure = (await supabase.auth.signOut({ scope: 'global' })).error;
  } catch (error) { failure = error; }
  const remaining = await supabase.auth.getSession();
  if (remaining.error) throw remaining.error;
  if (remaining.data.session) throw failure ?? new Error('Session was not cleared');
}

export function recoveryErrorMessage(error: unknown, opening = false): string {
  const detail = error as { code?: string; message?: string; status?: number } | null;
  const code = detail?.code ?? '';
  const message = detail?.message?.toLowerCase() ?? '';
  if (message.includes('not configured')) return '인증 서버 설정이 아직 준비되지 않았어요.';
  if (code === 'same_password') return '기존 비밀번호와 같아요. 다른 비밀번호를 입력해 주세요.';
  if (code === 'weak_password') return `더 안전한 비밀번호를 입력해 주세요. ${passwordRule}`;
  if (code.includes('rate_limit') || detail?.status === 429) return '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.';
  if (message.includes('network') || message.includes('fetch')) return '네트워크를 확인하고 다시 시도해 주세요.';
  if (opening || recoverySessionInvalid(error)) return '복구 링크가 만료됐거나 세션이 바뀌었어요. 재설정 메일을 다시 요청해 주세요.';
  return '저장 결과를 확인하지 못했어요. 같은 비밀번호로 다시 저장하거나 로그인해 확인해 주세요.';
}

export async function getInitialSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}


export function recoverySessionInvalid(error: unknown): boolean {
  const detail = error as { code?: string; message?: string; status?: number } | null;
  const code = detail?.code ?? '';
  return detail?.status === 401 || detail?.status === 403 || code.includes('expired') || code.includes('session') || code.includes('token') || !!detail?.message?.toLowerCase().includes('recovery session');
}
