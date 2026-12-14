import { supabase } from '@/lib/supabase';
import { isCalendarDate } from '@/shared/dates';

// S11 (TSK-005, TC-013): repeat rules. Every date is computed by the server, by one function that both
// the preview and the generation use, so what the preview shows is what gets created.
export const repeatFrequencies = ['DAILY', 'WEEKLY', 'MONTHLY'] as const;
export type RepeatFrequency = (typeof repeatFrequencies)[number];
export const repeatFrequencyLabels: Record<RepeatFrequency, string> = { DAILY: '매일', WEEKLY: '매주', MONTHLY: '매월' };
/** ISO weekdays: 1 = 월 … 7 = 일. */
export const isoWeekdays = [1, 2, 3, 4, 5, 6, 7] as const;
export const isoWeekdayLabels: Record<number, string> = { 1: '월', 2: '화', 3: '수', 4: '목', 5: '금', 6: '토', 7: '일' };
export const maxRepeatInterval = 365;
export const maxNotifyBefore = 30;
export const repeatPreviewCount = 5;

/** get_task().repeat: the series' active rule (or the stopped one) and this occurrence's slot. */
export type TaskRepeat = {
  rule_id: string; frequency: RepeatFrequency; interval: number; weekdays: number[] | null; day_of_month: number | null;
  starts_on: string; end_date: string | null; notify_before: number; active: boolean; scheduled_date: string | null;
};
export type RepeatDraft = {
  enabled: boolean; frequency: RepeatFrequency; interval: string; weekdays: number[]; dayOfMonth: string;
  endType: 'NEVER' | 'ON_DATE'; endDate: string; notifyBefore: string;
};
export type RepeatFieldErrors = Partial<Record<'interval' | 'weekdays' | 'dayOfMonth' | 'endDate' | 'notifyBefore', string>>;
export type RepeatReceipt = {
  household_id: string; occurrence_id: string; task_id: string; rule_id: string | null; version: number; generated: number; removed: number;
};
type RuleShape = { frequency: RepeatFrequency; interval: number; weekdays?: readonly number[] | null; day_of_month?: number | null; end_date?: string | null };

export const isoWeekday = (date: string) => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
};

/** TSK-005 defaults from the occurrence date: off; weekly on its weekday or monthly on its day; no end; no reminder. */
export const newRepeatDraft = (start: string): RepeatDraft => ({
  enabled: false, frequency: 'WEEKLY', interval: '1', weekdays: [isoWeekday(start)], dayOfMonth: String(Number(start.slice(8, 10))),
  endType: 'NEVER', endDate: '', notifyBefore: '0',
});
/** The form for an occurrence: its active rule, or the defaults when it does not repeat (any more). */
export const repeatDraftOf = (repeat: TaskRepeat | null, start: string): RepeatDraft => (repeat?.active ? {
  enabled: true, frequency: repeat.frequency, interval: String(repeat.interval), weekdays: repeat.weekdays ?? [isoWeekday(start)],
  dayOfMonth: String(repeat.day_of_month ?? Number(start.slice(8, 10))), endType: repeat.end_date ? 'ON_DATE' : 'NEVER',
  endDate: repeat.end_date ?? '', notifyBefore: String(repeat.notify_before),
} : newRepeatDraft(start));

const whole = (value: string, min: number, max: number) => /^\d{1,3}$/.test(value.trim()) && Number(value) >= min && Number(value) <= max;
/** TSK-005 checks before the server's: no zero interval, a weekday for weekly, a day for monthly, an end after the start. */
export function validateRepeatDraft(draft: RepeatDraft, start: string): RepeatFieldErrors {
  if (!draft.enabled) return {};
  const errors: RepeatFieldErrors = {};
  if (!whole(draft.interval, 1, maxRepeatInterval)) errors.interval = `반복 간격은 1~${maxRepeatInterval} 사이의 숫자로 입력해 주세요.`;
  if (draft.frequency === 'WEEKLY' && !draft.weekdays.length) errors.weekdays = '매주 반복은 요일을 1개 이상 골라 주세요.';
  if (draft.frequency === 'MONTHLY' && !whole(draft.dayOfMonth, 1, 31)) errors.dayOfMonth = '반복할 날짜는 1~31일 사이로 입력해 주세요.';
  if (draft.endType === 'ON_DATE') {
    if (!isCalendarDate(draft.endDate)) errors.endDate = '종료일을 2026-12-31 형식으로 입력해 주세요.';
    else if (draft.endDate < start) errors.endDate = `종료일은 시작일(${start}) 이후로 골라 주세요.`;
  }
  if (!whole(draft.notifyBefore, 0, maxNotifyBefore)) errors.notifyBefore = `미리 알림은 0~${maxNotifyBefore}일 사이로 입력해 주세요.`;
  return errors;
}

const ruleFields = (draft: RepeatDraft) => ({
  p_frequency: draft.frequency,
  p_interval: Number(draft.interval),
  p_weekdays: draft.frequency === 'WEEKLY' ? [...new Set(draft.weekdays)].sort((a, b) => a - b) : null,
  p_day_of_month: draft.frequency === 'MONTHLY' ? Number(draft.dayOfMonth) : null,
  p_end_date: draft.endType === 'ON_DATE' ? draft.endDate : null,
});

const longDate = (date: string) => `${date.slice(0, 4)}년 ${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
/** "매일", "3일마다", "매주 월·수", "2주마다 월", "매월 31일 (없는 날은 그달 말일)", with "· 2027년 3월 31일까지". */
export function describeRepeat(rule: RuleShape) {
  const every = rule.interval > 1;
  let text: string;
  if (rule.frequency === 'DAILY') text = every ? `${rule.interval}일마다` : '매일';
  else if (rule.frequency === 'WEEKLY') {
    const days = [...(rule.weekdays ?? [])].sort((a, b) => a - b).map((day) => isoWeekdayLabels[day]).join('·');
    text = `${every ? `${rule.interval}주마다` : '매주'} ${days}`;
  } else {
    const day = rule.day_of_month ?? 1;
    text = `${every ? `${rule.interval}개월마다` : '매월'} ${day}일${day >= 29 ? ' (없는 날은 그달 말일)' : ''}`;
  }
  return rule.end_date ? `${text} · ${longDate(rule.end_date)}까지` : text;
}
/** A draft described the same way, for the save confirmation. */
export const describeRepeatDraft = (draft: RepeatDraft) => describeRepeat({
  frequency: draft.frequency, interval: Number(draft.interval), weekdays: draft.weekdays, day_of_month: Number(draft.dayOfMonth),
  end_date: draft.endType === 'ON_DATE' ? draft.endDate : null,
});

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** TSK005_BTN_Save from an occurrence: from it on, the rule applies; a disabled draft stops the repeat after it. */
export async function setTaskRepeat(input: { householdId: string; occurrenceId: string; expectedVersion: number; draft: RepeatDraft }, requestId: string) {
  const client = requireSupabase();
  const rule = input.draft.enabled
    ? { ...ruleFields(input.draft), p_notify_before: Number(input.draft.notifyBefore) }
    : { p_frequency: null, p_interval: null, p_weekdays: null, p_day_of_month: null, p_end_date: null, p_notify_before: null };
  const { data, error } = await client.rpc('set_task_repeat', {
    p_request_id: requestId, p_household_id: input.householdId, p_occurrence_id: input.occurrenceId,
    p_expected_version: input.expectedVersion, ...rule,
  });
  if (error) throw error;
  return data as RepeatReceipt;
}

/** TSK005_BTN_Preview: the next dates from `start`, from the same server function as the occurrences. */
export async function previewTaskRepeat(input: { householdId: string; start: string; draft: RepeatDraft }): Promise<string[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('preview_task_repeat', {
    p_household_id: input.householdId, ...ruleFields(input.draft), p_starts_on: input.start, p_count: repeatPreviewCount,
  });
  if (error) throw error;
  return (data ?? []) as string[];
}

/** D-06: generates due occurrences (today and the next 90 days, or up to `through`) before a list is read. */
export async function fillTaskOccurrences(householdId: string, through: string | null = null) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('fill_task_occurrences', { p_household_id: householdId, p_through: through });
  if (error) throw error;
  return data as { household_id: string; through: string; generated: number };
}
