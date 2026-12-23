import { randomUUID } from 'expo-crypto';
import { memberLabel } from '@/features/household/members';
import { supabase } from '@/lib/supabase';
import { formatDay, householdToday } from '@/shared/dates';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';

/** S23-D, HOM-001: a task someone else finished in the last seven days that I have not thanked them for. */
export type ThankableTask = { occurrence_id: string; title: string; completed_by: string; completed_at: string };
/** TSK-003: one thanks for whoever finished the task. */
export type TaskThanks = { sender_id: string; created_at: string };
/** `recipient_id` is who finished the task when the thanks arrived; `sent` is false when I had thanked them before. */
export type ThanksReceipt = { household_id: string; occurrence_id: string; recipient_id: string; sent: boolean };

/** How many finished tasks the home offers at once; the next ones come as these are thanked. */
export const homeThanksLimit = 3;
/** One per thanks: a retry of the same thanks keeps it (`requestFor`), so the server answers it once. */
export const createThanksRequestId = () => randomUUID();

/** The second line of a home row: who finished it and on which household day, e.g. "아빠 · 오늘 완료". */
export const thankableDetail = (task: ThankableTask, me: string | undefined, today: string, names?: ReadonlyMap<string, string>) =>
  `${memberLabel(task.completed_by, me, names)} · ${formatDay(householdToday(new Date(task.completed_at)), today)} 완료`;

/** Who thanked, me first and the others in the order they did, e.g. "나, 엄마". */
export const thanksSenders = (thanks: readonly TaskThanks[], me: string | undefined, names?: ReadonlyMap<string, string>) =>
  [...thanks].sort((a, b) => Number(b.sender_id === me) - Number(a.sender_id === me))
    .map((entry) => memberLabel(entry.sender_id, me, names)).join(', ');

/** What the sender is told: the thanks went to whoever had finished the task when it arrived. */
export const thanksSentMessage = (receipt: ThanksReceipt, me: string | undefined, names?: ReadonlyMap<string, string>) =>
  receipt.sent ? `${memberLabel(receipt.recipient_id, me, names)}님에게 고마워요를 보냈어요.`
    : `${memberLabel(receipt.recipient_id, me, names)}님에게 이미 고마워요를 보낸 일이에요.`;

export function thanksErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'NOT_DONE') return '완료가 취소된 할 일이에요. 다시 끝나면 고마워요를 보낼 수 있어요.';
  if (message === 'OWN_TASK') return '내가 끝낸 일에는 고마워요를 보낼 수 없어요.';
  if (message === 'DOER_GONE') return '이 일을 끝낸 가족이 지금 가족 공간에 없어서 고마워요를 보낼 수 없어요.';
  if (code === 'PT404') return '할 일을 찾을 수 없어요. 삭제됐거나 더 이상 볼 수 없어요.';
  if (code === '42501') return '이 가족 공간에서 고마워요를 보낼 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  return '고마워요를 보내지 못했어요. 잠시 후 다시 시도해 주세요.';
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** HOM-001: what others finished lately that I can read and have not thanked for, newest first. */
export async function listThankableTasks(householdId: string, limit = homeThanksLimit): Promise<ThankableTask[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_thankable_tasks', { p_household_id: householdId, p_limit: limit });
  if (error) throw error;
  return (data ?? []) as ThankableTask[];
}

/** TSK-003: the thanks for whoever finished this task, oldest first; none while it is not finished. */
export async function listTaskThanks(householdId: string, occurrenceId: string): Promise<TaskThanks[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_task_thanks', { p_household_id: householdId, p_occurrence_id: occurrenceId });
  if (error) throw error;
  return (data ?? []) as TaskThanks[];
}

/** One thanks from me for whoever finished the task: their inbox row and push are made by the server. */
export async function sendTaskThanks(input: { householdId: string; occurrenceId: string }, requestId: string): Promise<ThanksReceipt> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('send_task_thanks', {
    p_request_id: requestId, p_household_id: input.householdId, p_occurrence_id: input.occurrenceId,
  });
  if (error) throw error;
  return data as ThanksReceipt;
}
