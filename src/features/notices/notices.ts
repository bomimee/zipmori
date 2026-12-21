import { supabase } from '@/lib/supabase';
import { householdToday } from '@/shared/dates';
import { commonErrorMessage, errorText } from '@/shared/errors';

// S18-N: notices the operator posts to every account (migration 33, docs/APP_NOTICE_DB.md). The terms and the privacy
// policy promise one for an unfavorable change to members without an email address (user decision 2026-12-21, (a)).

export type AppNotice = {
  id: string;
  title: string;
  body: string;
  link_url: string | null;
  starts_at: string;
};

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** The running notices the caller has not confirmed, oldest first; none when the server has no S18-N yet. */
export async function getMyAppNotices(): Promise<AppNotice[]> {
  const { data, error } = await requireSupabase().rpc('get_my_app_notices');
  if (error?.code === 'PGRST202') return [];
  if (error) throw error;
  return (data ?? []) as AppNotice[];
}

/** Marks a notice as confirmed by the caller; confirming it again changes nothing. */
export async function readAppNotice(noticeId: string): Promise<void> {
  const { error } = await requireSupabase().rpc('read_app_notice', { p_notice_id: noticeId });
  if (error) throw error;
}

/** Blank lines separate paragraphs; single line breaks stay inside one. */
export function noticeParagraphs(body: string): string[] {
  return body.split(/\r?\n[ \t]*\r?\n/).map((part) => part.trim()).filter(Boolean);
}

/** The day a notice was posted, in the household time zone, such as "2026년 12월 21일". */
export function noticeDay(iso: string): string {
  const [year, month, day] = householdToday(new Date(iso)).split('-').map(Number);
  return `${year}년 ${month}월 ${day}일`;
}

/** NOT_FOUND: the operator removed the notice while it was open, so there is nothing left to confirm. */
export const noticeIsGone = (error: unknown) => errorText(error) === 'NOT_FOUND';

export function noticeErrorMessage(error: unknown): string {
  return commonErrorMessage(error) ?? '공지를 확인 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
