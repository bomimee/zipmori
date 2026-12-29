import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';
import { addMonths, dDay, formatDay, isCalendarDate } from '@/shared/dates';
import { memberLabel } from '@/features/household/members';
import type { TaskStatus } from '@/features/tasks/tasks';

// S13 (EXP-001~003, TC-015/016): expiry dates with a visibility (P-05, D-10, D-11), renewal history and prep tasks.
// S23-F: a family birthday is a deadline of its own category, with its own form and words (birthdays.ts).
export const deadlineCategories = ['INSURANCE', 'CAR', 'CONTRACT', 'DOCUMENT', 'OTHER', 'BIRTHDAY'] as const;
export type DeadlineCategory = (typeof deadlineCategories)[number];
export const deadlineCategoryLabels: Record<DeadlineCategory, string> = {
  INSURANCE: '보험', CAR: '자동차', CONTRACT: '계약', DOCUMENT: '문서', OTHER: '기타', BIRTHDAY: '생일',
};
/** What EXP-002 offers: a birthday is registered through its own form. */
export type ExpiryCategory = Exclude<DeadlineCategory, 'BIRTHDAY'>;
export const expiryCategories = deadlineCategories.filter((value): value is ExpiryCategory => value !== 'BIRTHDAY');
export type DeadlineCategoryFilter = 'ALL' | DeadlineCategory;
export const deadlineCategoryFilters: readonly DeadlineCategoryFilter[] = ['ALL', ...deadlineCategories];
export const deadlineStatusFilters = ['ALL', 'DUE_SOON', 'EXPIRED', 'NORMAL'] as const;
export type DeadlineStatusFilter = (typeof deadlineStatusFilters)[number];
export type DeadlineStatus = Exclude<DeadlineStatusFilter, 'ALL'>;
export const deadlineStatusLabels: Record<DeadlineStatus, string> = { DUE_SOON: '만료 임박', EXPIRED: '만료됨', NORMAL: '여유 있음' };
export const deadlineStatusFilterLabels: Record<DeadlineStatusFilter, string> = { ALL: '전체', ...deadlineStatusLabels };
/** The same states as the birthday view of the list names them (S23-F): a birthday is coming or has passed, it does not expire. */
export const birthdayStatusFilterLabels: Record<DeadlineStatusFilter, string> = { ...deadlineStatusFilterLabels, DUE_SOON: '곧 생일', EXPIRED: '지난 생일' };
/** A deadline's state in words. A birthday does not expire: it is today, coming, or has passed (and far off says nothing). */
export function deadlineStatusText(category: DeadlineCategory | null | undefined, status: DeadlineStatus, daysLeft?: number) {
  if (category !== 'BIRTHDAY') return deadlineStatusLabels[status];
  if (daysLeft === 0) return '오늘 생일';
  return status === 'EXPIRED' ? '지난 생일' : status === 'DUE_SOON' ? '곧 생일' : null;
}
export const deadlineSorts = ['DUE', 'NAME'] as const;
export type DeadlineSort = (typeof deadlineSorts)[number];
export const deadlineSortLabels: Record<DeadlineSort, string> = { DUE: '기한순', NAME: '이름순' };
export const visibilities = ['HOUSEHOLD', 'PRIVATE', 'SELECTED'] as const;
export type Visibility = (typeof visibilities)[number];
export const visibilityLabels: Record<Visibility, string> = { HOUSEHOLD: '가족 전체', PRIVATE: '나만 보기', SELECTED: '선택한 가족만' };
/** P-05: shown before saving, so everyone knows who will see it. */
export const visibilityDescriptions: Record<Visibility, string> = {
  HOUSEHOLD: '가족 모두가 보고 수정할 수 있어요.',
  PRIVATE: '등록한 사람만 보고 수정할 수 있어요. 관리자도 볼 수 없어요.',
  SELECTED: '등록한 사람과 고른 가족만 볼 수 있어요. 수정과 공개 범위 변경은 등록한 사람만 할 수 있어요.',
};
export const repeatUnits = ['MONTH', 'YEAR'] as const;
export type RepeatUnit = (typeof repeatUnits)[number];
export const repeatUnitLabels: Record<RepeatUnit, string> = { MONTH: '개월', YEAR: '년' };
/** EXP002_ReminderOffsets choices: days before the expiry date (0 = on the day). */
export const deadlineReminderChoices = [0, 1, 3, 7, 14, 30] as const;
/** D-07: 30 days, 7 days before and on the day. */
export const defaultDeadlineReminders = [0, 7, 30];
export const maxDeadlineReminders = 5;
export const maxRepeatValue = 999;
export const maxSelectedMembers = 20;
/** D-07: an expiry date is due soon within 30 days. */
export const deadlineDueSoonDays = 30;
export const deadlinePageSize = 50;

export type DeadlineSummary = {
  deadline_id: string; category: DeadlineCategory; title: string; expires_on: string; status: DeadlineStatus; days_left: number;
  target_member_id: string | null; assignee_id: string | null; visibility: Visibility; owner_id: string | null; can_edit: boolean;
  /** The assignee while they can read it, else the owner; null when nobody in the family can be reminded. */
  reminder_to: string | null; round: number; version: number; updated_at: string; sort_key: string; total_count: number; due_count: number;
};
export type Deadline = {
  deadline_id: string; category: DeadlineCategory; title: string; expires_on: string; status: DeadlineStatus; days_left: number;
  target_member_id: string | null; assignee_id: string | null; repeat_value: number | null; repeat_unit: RepeatUnit | null;
  reminders: number[]; description: string | null; visibility: Visibility;
  /** The selected readers besides the owner (SELECTED only). */
  members: string[]; owner_id: string | null;
  /** D-11: content edits (everyone for HOUSEHOLD, the owner otherwise) and ACL changes (the owner only). */
  can_edit: boolean; can_share: boolean; reminder_to: string | null;
  /** Active members who can read it: the only ones who may be assigned (D-10). */
  allowed_assignees: string[]; round: number; version: number; created_at: string; updated_at: string;
};
export type DeadlineRenewal = {
  renewal_id: string; round: number; previous_expires_on: string; expires_on: string; renewed_by: string | null; created_at: string;
};
export type DeadlineTask = {
  occurrence_id: string; task_id: string; title: string; status: TaskStatus; due_date: string | null;
  due_time: string | null; assignees: string[]; completed_at: string | null;
};
export type DeadlineFilters = {
  category: DeadlineCategoryFilter; status: DeadlineStatusFilter; target: string | null; query: string; sort: DeadlineSort;
};
export const defaultDeadlineFilters: DeadlineFilters = { category: 'ALL', status: 'ALL', target: null, query: '', sort: 'DUE' };
export type DeadlineCursor = { key: string; id: string };
export type DeadlinePage = { rows: DeadlineSummary[]; next: DeadlineCursor | null };

export type DeadlineDraft = {
  category: DeadlineCategory | null; title: string; expiresOn: string; target: string | null; assignee: string | null;
  repeatEnabled: boolean; repeatValue: string; repeatUnit: RepeatUnit; reminders: number[]; description: string;
  visibility: Visibility; members: string[];
};
export type DeadlineFieldErrors = Partial<Record<'category' | 'title' | 'expiresOn' | 'assignee' | 'repeatValue' | 'reminders'
  | 'description' | 'members', string>>;

/** EXP002_Assignee defaults to the person registering it. */
export const newDeadlineDraft = (actorId: string | null): DeadlineDraft => ({
  category: null, title: '', expiresOn: '', target: null, assignee: actorId, repeatEnabled: false, repeatValue: '1', repeatUnit: 'YEAR',
  reminders: [...defaultDeadlineReminders], description: '', visibility: 'HOUSEHOLD', members: [],
});
export const draftOfDeadline = (deadline: Deadline): DeadlineDraft => ({
  category: deadline.category, title: deadline.title, expiresOn: deadline.expires_on, target: deadline.target_member_id,
  assignee: deadline.assignee_id, repeatEnabled: deadline.repeat_value !== null,
  repeatValue: String(deadline.repeat_value ?? 1), repeatUnit: deadline.repeat_unit ?? 'YEAR', reminders: [...deadline.reminders],
  description: deadline.description ?? '', visibility: deadline.visibility, members: [...deadline.members],
});

/** D-10: who can be the assignee under the draft's visibility (the owner always can). */
export function allowedAssignees(draft: Pick<DeadlineDraft, 'visibility' | 'members'>, ownerId: string | null, activeMembers: readonly string[]) {
  if (draft.visibility === 'HOUSEHOLD') return [...activeMembers];
  const readers = new Set([ownerId, ...(draft.visibility === 'SELECTED' ? draft.members : [])]);
  return activeMembers.filter((id) => readers.has(id));
}

const wholeRepeat = (value: string) => /^\d{1,3}$/.test(value.trim()) && Number(value) >= 1 && Number(value) <= maxRepeatValue;
/** EXP-002 checks before the server's. A past date is allowed (TC-015). */
export function validateDeadlineDraft(draft: DeadlineDraft, ownerId: string | null, activeMembers: readonly string[]): DeadlineFieldErrors {
  const errors: DeadlineFieldErrors = {};
  if (!draft.category) errors.category = '카테고리를 골라 주세요.';
  if (!draft.title.trim() || draft.title.trim().length > 100) errors.title = '기한 이름은 1~100자로 입력해 주세요.';
  if (!isCalendarDate(draft.expiresOn.trim())) errors.expiresOn = '만료일을 2027-03-01 형식으로 입력해 주세요.';
  if (draft.repeatEnabled && !wholeRepeat(draft.repeatValue)) errors.repeatValue = `반복 주기는 1~${maxRepeatValue} 사이의 숫자로 입력해 주세요.`;
  if (new Set(draft.reminders).size > maxDeadlineReminders) errors.reminders = `알림 시점은 ${maxDeadlineReminders}개까지 고를 수 있어요.`;
  if (draft.description.trim().length > 1000) errors.description = '메모는 1000자까지 입력할 수 있어요.';
  const members = draft.members.filter((id) => id !== ownerId);
  if (draft.visibility === 'SELECTED' && members.length === 0) errors.members = '함께 볼 가족을 한 명 이상 골라 주세요.';
  else if (members.length > maxSelectedMembers) errors.members = `함께 볼 가족은 ${maxSelectedMembers}명까지 고를 수 있어요.`;
  if (draft.assignee && !allowedAssignees(draft, ownerId, activeMembers).includes(draft.assignee)) {
    errors.assignee = '담당자는 이 만료일을 볼 수 있는 사람 중에서 골라 주세요.';
  }
  return errors;
}

/** EXP003_BTN_Renew suggestion from the usual period; D-09: it is offered, never saved without being entered. */
export function suggestedRenewal(deadline: Pick<Deadline, 'expires_on' | 'repeat_value' | 'repeat_unit'>) {
  if (!deadline.repeat_value || !deadline.repeat_unit) return null;
  return addMonths(deadline.expires_on, deadline.repeat_value * (deadline.repeat_unit === 'YEAR' ? 12 : 1));
}
export function validateRenewal(expiresOn: string, current: string): string | undefined {
  if (!isCalendarDate(expiresOn.trim())) return '새 만료일을 2027-03-01 형식으로 입력해 주세요.';
  if (expiresOn.trim() <= current) return '새 만료일은 지금 만료일보다 뒤 날짜로 입력해 주세요.';
  return undefined;
}

/** "1년마다", "6개월마다". */
export const describeRepeat = (value: number | null, unit: RepeatUnit | null) =>
  (value && unit ? `${value}${repeatUnitLabels[unit]}마다` : '반복 안 함');
export const visibilityBadge = (visibility: Visibility) => (visibility === 'HOUSEHOLD' ? null : visibilityLabels[visibility]);
export const needsReminderLabel = '알림 받을 사람 없음';
/**
 * EXP-001 row: category, date in words, D-day, status, the person it is about and who sees it. A birthday says when
 * it is, and never that nobody is reminded: its reminders go to everyone who reads it, not to one person.
 */
export const deadlineRowDetail = (row: DeadlineSummary, actorId: string | undefined, today: string, names?: ReadonlyMap<string, string>) => [
  ...(row.category === 'BIRTHDAY'
    ? [`생일 ${formatDay(row.expires_on, today)}`, dDay(row.days_left), deadlineStatusText(row.category, row.status, row.days_left)]
    : [deadlineCategoryLabels[row.category], `만료 ${formatDay(row.expires_on, today)}`, dDay(row.days_left), deadlineStatusLabels[row.status]]),
  row.target_member_id && `대상 ${memberLabel(row.target_member_id, actorId, names)}`, visibilityBadge(row.visibility),
  row.category !== 'BIRTHDAY' && !row.reminder_to && needsReminderLabel,
].filter(Boolean).join(' · ');
/** Who is reminded, in words: the assignee, the owner standing in, or nobody (never the whole family). */
export const describeDeadlineReminderTo = (
  deadline: Pick<Deadline, 'assignee_id' | 'reminder_to'>, actorId: string | undefined, names?: ReadonlyMap<string, string>,
) =>
  (!deadline.reminder_to ? `없음 · 담당자를 정해 주세요`
    : deadline.reminder_to === deadline.assignee_id ? memberLabel(deadline.reminder_to, actorId, names)
      : `${memberLabel(deadline.reminder_to, actorId, names)} (등록한 사람)`);

export function deadlineErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'TARGET_NOT_MEMBER') return '대상 구성원이 지금 가족 구성원이 아니에요. 다시 골라 주세요.';
  if (message === 'ASSIGNEE_NOT_MEMBER') return '선택한 담당자가 지금 가족 구성원이 아니에요. 담당자를 다시 골라 주세요.';
  if (message === 'ASSIGNEE_NOT_ALLOWED') return '담당자는 이 만료일을 볼 수 있는 사람 중에서 골라 주세요.';
  if (message === 'SELECTED_NOT_MEMBER') return '함께 볼 가족 중 지금 구성원이 아닌 사람이 있어요. 다시 골라 주세요.';
  if (message === 'NOT_OWNER') return '이 만료일의 내용과 공개 범위는 등록한 사람만 바꿀 수 있어요.';
  if (message === 'NOT_AFTER_CURRENT') return '새 만료일은 지금 만료일보다 뒤 날짜로 입력해 주세요.';
  if (message === 'ALREADY_RENEWED') return '다른 가족이 이미 이번 갱신을 완료했어요. 최신 만료일을 확인해 주세요.';
  if (message === 'DEADLINE_CHANGED' || code === 'PT409') return '다른 가족이 먼저 이 만료일을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.';
  if (code === 'PT404') return '만료일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.';
  if (code === '42501') return '이 가족 공간의 만료일에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  if (code === '22023') return '입력값을 다시 확인해 주세요.';
  return '만료일 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
/**
 * EXP-001 sends only what its filters offer, so a refused value means a server that does not know one of them yet
 * (a birthday before its migration, S23-F).
 */
export const deadlineListErrorMessage = (error: unknown) =>
  (errorCode(error) === '22023' ? '서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.' : deadlineErrorMessage(error));
/** The stored copy is outdated, gone or no longer visible: reload before trying again. */
export const isStaleDeadlineError = (error: unknown) => ['PT409', 'PT404'].includes(errorCode(error));

export const createDeadlineRequestId = () => randomUUID();

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}
const nullable = (value: string) => value.trim() || null;

export async function listDeadlines({ householdId, filters, after = null }: {
  householdId: string; filters: DeadlineFilters; after?: DeadlineCursor | null;
}): Promise<DeadlinePage> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_deadlines', {
    p_household_id: householdId, p_category: filters.category, p_status: filters.status, p_target_id: filters.target,
    p_query: nullable(filters.query), p_sort: filters.sort, p_after_key: after?.key ?? null, p_after_id: after?.id ?? null,
    p_limit: deadlinePageSize,
  });
  if (error) throw error;
  const rows = (data ?? []) as DeadlineSummary[];
  const last = rows.at(-1);
  return { rows, next: rows.length === deadlinePageSize && last ? { key: last.sort_key, id: last.deadline_id } : null };
}

export async function getDeadline(householdId: string, deadlineId: string): Promise<Deadline> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_deadline', { p_household_id: householdId, p_deadline_id: deadlineId });
  if (error) throw error;
  const [row] = (data ?? []) as Deadline[];
  if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
  return row;
}

export async function listDeadlineRenewals(householdId: string, deadlineId: string): Promise<DeadlineRenewal[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_deadline_renewals', { p_household_id: householdId, p_deadline_id: deadlineId, p_limit: 50 });
  if (error) throw error;
  return (data ?? []) as DeadlineRenewal[];
}

export async function listDeadlineTasks(householdId: string, deadlineId: string): Promise<DeadlineTask[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_deadline_tasks', { p_household_id: householdId, p_deadline_id: deadlineId });
  if (error) throw error;
  return (data ?? []) as DeadlineTask[];
}

type DeadlineValues = { householdId: string } & DeadlineDraft;
const fields = (input: DeadlineValues) => ({
  p_category: input.category, p_title: input.title.trim(), p_expires_on: input.expiresOn.trim(), p_target_id: input.target,
  p_assignee_id: input.assignee, p_repeat_value: input.repeatEnabled ? Number(input.repeatValue) : null,
  p_repeat_unit: input.repeatEnabled ? input.repeatUnit : null, p_reminders: [...new Set(input.reminders)].sort((a, b) => a - b),
  p_description: nullable(input.description), p_visibility: input.visibility,
  p_members: input.visibility === 'SELECTED' ? [...new Set(input.members)].sort() : [],
});
export type DeadlineReceipt = { household_id: string; deadline_id: string; version: number };

/** EXP002_BTN_Save (create): reminders before now are never booked (TC-015). */
export async function createDeadline(input: DeadlineValues, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('create_deadline', { p_request_id: requestId, p_household_id: input.householdId, ...fields(input) });
  if (error) throw error;
  return data as DeadlineReceipt & { round: number; status: DeadlineStatus; reminders_scheduled: number };
}

/** EXP-002 EDIT with the version read. Narrowing who can see it takes the others off its open prep tasks. */
export async function updateDeadline(input: DeadlineValues & { deadlineId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('update_deadline', {
    p_request_id: requestId, p_household_id: input.householdId, p_deadline_id: input.deadlineId,
    p_expected_version: input.expectedVersion, ...fields(input),
  });
  if (error) throw error;
  return data as DeadlineReceipt & { rescheduled: boolean; tasks_unassigned: number };
}

/** EXP003_BTN_Renew (TC-016): the round shown and the new date entered; history and reminders change together. */
export async function renewDeadline(input: { householdId: string; deadlineId: string; expectedRound: number; expiresOn: string }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('renew_deadline', {
    p_request_id: requestId, p_household_id: input.householdId, p_deadline_id: input.deadlineId,
    p_expected_round: input.expectedRound, p_expires_on: input.expiresOn.trim(),
  });
  if (error) throw error;
  return data as DeadlineReceipt & { renewal_id: string; round: number; expires_on: string; status: DeadlineStatus; reminders_scheduled: number };
}

/** EXP002/003_BTN_Delete: logical delete; history and prep tasks stay, still behind the deadline's ACL (D-10). */
export async function deleteDeadline(input: { householdId: string; deadlineId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('delete_deadline', {
    p_request_id: requestId, p_household_id: input.householdId, p_deadline_id: input.deadlineId, p_expected_version: input.expectedVersion,
  });
  if (error) throw error;
  return data as DeadlineReceipt & { deleted: boolean; reminders_cancelled: number };
}
