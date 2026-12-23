import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';
import { addDays, addMonths, dDay, formatDay, isCalendarDate } from '@/shared/dates';
import { describeReminders, reminderLabel } from '@/shared/reminders';
import { memberLabel } from '@/features/household/members';

// S12 (CNS-001~003, TC-008~010): consumables, their replacement history and reminders.
export const consumableStatusFilters = ['ALL', 'DUE_SOON', 'OVERDUE', 'NORMAL'] as const;
export type ConsumableStatusFilter = (typeof consumableStatusFilters)[number];
export type ConsumableStatus = Exclude<ConsumableStatusFilter, 'ALL'>;
export const consumableStatusFilterLabels: Record<ConsumableStatusFilter, string> = {
  ALL: '전체', DUE_SOON: '교체 임박', OVERDUE: '교체 지남', NORMAL: '여유 있음',
};
export const cycleUnits = ['DAY', 'WEEK', 'MONTH'] as const;
export type CycleUnit = (typeof cycleUnits)[number];
export const cycleUnitLabels: Record<CycleUnit, string> = { DAY: '일', WEEK: '주', MONTH: '개월' };
/** CNS002_Reminders choices: days before the next date (0 = on the day). */
export const reminderChoices = [0, 1, 3, 7, 14, 30] as const;
/** D-07: 3 days before and on the day. */
export const defaultReminders = [0, 3];
export const maxReminders = 5;
export const maxCycleValue = 999;
/** D-07: a consumable is due soon within 7 days. */
export const dueSoonDays = 7;
export const consumablePageSize = 50;

export type ConsumableSummary = {
  consumable_id: string; item_id: string; item_name: string; name: string; last_replaced_on: string; next_replace_on: string;
  cycle_value: number; cycle_unit: CycleUnit; status: ConsumableStatus; days_left: number; assignee_id: string | null;
  /** P-04: who gets the reminders (the assignee, else the creator); null when neither is in the family. */
  reminder_to: string | null; round: number; version: number; updated_at: string; total_count: number; due_count: number;
};
export type Consumable = {
  consumable_id: string; item_id: string; item_name: string; location_id: string; location_path: { id: string; name: string }[];
  name: string; last_replaced_on: string; next_replace_on: string; cycle_value: number; cycle_unit: CycleUnit;
  status: ConsumableStatus; days_left: number; assignee_id: string | null; reminder_to: string | null; reminders: number[]; model_number: string | null;
  purchase_url: string | null; description: string | null; round: number; created_by: string | null; created_at: string;
  updated_at: string; version: number;
};
export type ConsumableReplacement = {
  replacement_id: string; round: number; replaced_on: string; scheduled_on: string; next_replace_on: string;
  cycle_value: number; cycle_unit: CycleUnit; replaced_by: string | null; created_at: string;
};
export type ConsumableFilters = { status: ConsumableStatusFilter; query: string };
export const defaultConsumableFilters: ConsumableFilters = { status: 'ALL', query: '' };
export type ConsumableCursor = { nextDate: string; id: string };
export type ConsumablePage = { rows: ConsumableSummary[]; next: ConsumableCursor | null };
export type ConsumableItemLink = { id: string; name: string };
export type ConsumableDraft = {
  item: ConsumableItemLink | null; name: string; lastReplacedOn: string; cycleValue: string; cycleUnit: CycleUnit;
  /** Empty while it follows the last replacement and the cycle (CNS002_EVT_Calculate). */
  nextReplaceOn: string; assignee: string | null; reminders: number[]; modelNumber: string; purchaseUrl: string; description: string;
};
export type ConsumableFieldErrors = Partial<Record<'item' | 'name' | 'lastReplacedOn' | 'cycleValue' | 'nextReplaceOn' | 'reminders'
  | 'modelNumber' | 'purchaseUrl' | 'description', string>>;

/** CNS002_EVT_Calculate, the same rule as the server: the actual date plus the cycle, months by the calendar. */
export function nextReplaceDate(last: string, value: number, unit: CycleUnit) {
  if (unit === 'DAY') return addDays(last, value);
  if (unit === 'WEEK') return addDays(last, 7 * value);
  return addMonths(last, value);
}
/** The next date the draft would save: the one set by hand, or the computed one (null while the inputs are invalid). */
export function draftNextDate(draft: ConsumableDraft) {
  if (draft.nextReplaceOn.trim()) return draft.nextReplaceOn.trim();
  const value = Number(draft.cycleValue);
  if (!isCalendarDate(draft.lastReplacedOn.trim()) || !wholeCycle(draft.cycleValue)) return null;
  return nextReplaceDate(draft.lastReplacedOn.trim(), value, draft.cycleUnit);
}

export const newConsumableDraft = (today: string, item: ConsumableItemLink | null = null): ConsumableDraft => ({
  item, name: '', lastReplacedOn: today, cycleValue: '3', cycleUnit: 'MONTH', nextReplaceOn: '', assignee: null,
  reminders: [...defaultReminders], modelNumber: '', purchaseUrl: '', description: '',
});
/** CNS-002 EDIT: a stored date that differs from the computed one was set by hand and stays. */
export function draftOfConsumable(consumable: Consumable): ConsumableDraft {
  const computed = nextReplaceDate(consumable.last_replaced_on, consumable.cycle_value, consumable.cycle_unit);
  return {
    item: { id: consumable.item_id, name: consumable.item_name }, name: consumable.name, lastReplacedOn: consumable.last_replaced_on,
    cycleValue: String(consumable.cycle_value), cycleUnit: consumable.cycle_unit,
    nextReplaceOn: consumable.next_replace_on === computed ? '' : consumable.next_replace_on, assignee: consumable.assignee_id,
    reminders: [...consumable.reminders], modelNumber: consumable.model_number ?? '', purchaseUrl: consumable.purchase_url ?? '',
    description: consumable.description ?? '',
  };
}

const wholeCycle = (value: string) => /^\d{1,3}$/.test(value.trim()) && Number(value) >= 1 && Number(value) <= maxCycleValue;
const webAddress = /^https?:\/\/[^\s/?#]+\S*$/i;
/** CNS-002 checks before the server's: no zero cycle, no future replacement, a next date after it, a web address. */
export function validateConsumableDraft(draft: ConsumableDraft, today: string): ConsumableFieldErrors {
  const errors: ConsumableFieldErrors = {};
  const last = draft.lastReplacedOn.trim();
  const next = draft.nextReplaceOn.trim();
  if (!draft.item) errors.item = '관련 물건을 골라 주세요.';
  if (!draft.name.trim() || draft.name.trim().length > 100) errors.name = '소모품 이름은 1~100자로 입력해 주세요.';
  if (!isCalendarDate(last)) errors.lastReplacedOn = '최근 교체일을 2026-12-01 형식으로 입력해 주세요.';
  else if (last > today) errors.lastReplacedOn = '최근 교체일은 오늘이나 지난 날짜로 입력해 주세요.';
  if (!wholeCycle(draft.cycleValue)) errors.cycleValue = `교체 주기는 1~${maxCycleValue} 사이의 숫자로 입력해 주세요.`;
  if (next && !isCalendarDate(next)) errors.nextReplaceOn = '다음 교체일을 2027-03-01 형식으로 입력해 주세요.';
  else if (next && !errors.lastReplacedOn && next <= last) errors.nextReplaceOn = '다음 교체일은 최근 교체일 이후로 골라 주세요.';
  if (draft.reminders.length > maxReminders) errors.reminders = `알림 시점은 ${maxReminders}개까지 고를 수 있어요.`;
  if (draft.modelNumber.trim().length > 100) errors.modelNumber = '규격은 100자까지 입력할 수 있어요.';
  const url = draft.purchaseUrl.trim();
  if (url && (url.length > 2000 || !webAddress.test(url))) errors.purchaseUrl = '구매 링크는 https://로 시작하는 주소로 입력해 주세요.';
  if (draft.description.trim().length > 1000) errors.description = '메모는 1000자까지 입력할 수 있어요.';
  return errors;
}
/** CNS002_PurchaseUrl: https is recommended, http is allowed with a note. */
export const isPlainHttp = (url: string) => /^http:\/\//i.test(url.trim());

const oneLine = (text: string) => text.trim().replace(/\s+/g, ' ');
/** S22-K: what a shop search looks for, the name with its size or model so a cheaper part of another size ranks lower; once if the name has it. */
export function shopSearchWords(consumable: Pick<Consumable, 'name' | 'model_number'>) {
  const name = oneLine(consumable.name);
  const model = oneLine(consumable.model_number ?? '');
  return model && !name.toLowerCase().includes(model.toLowerCase()) ? `${name} ${model}` : name;
}
/**
 * S22-K: Coupang's own search with '낮은가격순' chosen (`sorter=salePriceAsc`, seen on its search page 2026-12-23).
 * Opened only when someone presses the button; no partner tag, key or price read, and the person picks the product there.
 */
export const coupangSearchUrl = (words: string) => `https://www.coupang.com/np/search?q=${encodeURIComponent(oneLine(words))}&sorter=salePriceAsc`;

/** "3개월마다", "2주마다", "10일마다". */
export const describeCycle = (value: number, unit: CycleUnit) => `${value}${cycleUnitLabels[unit]}마다`;
// CNS002_Reminders and CNS003_DDay wording is shared with S13 deadlines.
export { dDay, describeReminders, reminderLabel };
export const consumableStatusLabels: Record<ConsumableStatus, string> = { DUE_SOON: '교체 임박', OVERDUE: '교체 지남', NORMAL: '여유 있음' };
/** CNS-001 row: item, next date in words, D-day, status and assignee. */
export const consumableRowDetail = (row: ConsumableSummary, actorId: string | undefined, today: string, names?: ReadonlyMap<string, string>) => [
  row.item_name, `다음 교체 ${formatDay(row.next_replace_on, today)}`, dDay(row.days_left), consumableStatusLabels[row.status],
  row.assignee_id && `담당 ${memberLabel(row.assignee_id, actorId, names)}`, !row.reminder_to && needsAssigneeLabel,
].filter(Boolean).join(' · ');
export const needsAssigneeLabel = '담당 재지정 필요';
/** P-04 in words: the assignee, the creator standing in, or nobody (never the whole family). */
export const describeReminderTo = (
  consumable: Pick<Consumable, 'assignee_id' | 'reminder_to'>, actorId: string | undefined, names?: ReadonlyMap<string, string>,
) =>
  (!consumable.reminder_to ? `없음 · ${needsAssigneeLabel}`
    : consumable.reminder_to === consumable.assignee_id ? memberLabel(consumable.reminder_to, actorId, names)
      : `${memberLabel(consumable.reminder_to, actorId, names)} (등록한 사람)`);

export function consumableErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'ITEM_NOT_FOUND') return '관련 물건이 삭제됐거나 접근할 수 없어요. 물건을 다시 골라 주세요.';
  if (message === 'ASSIGNEE_NOT_MEMBER') return '선택한 담당자가 지금 가족 구성원이 아니에요. 담당자를 다시 골라 주세요.';
  if (message === 'INVALID_URL') return '구매 링크는 https://로 시작하는 주소로 입력해 주세요.';
  if (message === 'NEXT_BEFORE_LAST') return '다음 교체일은 최근 교체일 이후로 골라 주세요.';
  if (message === 'FUTURE_DATE') return '교체일은 오늘이나 지난 날짜로 입력해 주세요.';
  if (message === 'BEFORE_LAST_REPLACEMENT') return '실제 교체일은 최근 교체일보다 앞설 수 없어요. 날짜를 다시 확인해 주세요.';
  if (message === 'ALREADY_REPLACED') return '다른 가족이 이미 이번 교체를 완료했어요. 최신 일정을 확인해 주세요.';
  if (message === 'CONSUMABLE_CHANGED' || code === 'PT409') return '다른 가족이 먼저 이 소모품을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.';
  if (code === 'PT404') return '소모품을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.';
  if (code === '42501') return '이 가족 공간의 소모품에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  if (code === '22023') return '입력값을 다시 확인해 주세요.';
  return '소모품 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
/** The stored copy is outdated or gone: reload before trying again. */
export const isStaleConsumableError = (error: unknown) => ['PT409', 'PT404'].includes(errorCode(error)) && errorText(error) !== 'ITEM_NOT_FOUND';

export const createConsumableRequestId = () => randomUUID();

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}
const nullable = (value: string) => value.trim() || null;

export async function listConsumables({ householdId, filters, itemId = null, after = null }: {
  householdId: string; filters: ConsumableFilters; itemId?: string | null; after?: ConsumableCursor | null;
}): Promise<ConsumablePage> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_consumables', {
    p_household_id: householdId, p_status: filters.status, p_query: nullable(filters.query), p_item_id: itemId,
    p_after_next_date: after?.nextDate ?? null, p_after_id: after?.id ?? null, p_limit: consumablePageSize,
  });
  if (error) throw error;
  const rows = (data ?? []) as ConsumableSummary[];
  const last = rows.at(-1);
  return { rows, next: rows.length === consumablePageSize && last ? { nextDate: last.next_replace_on, id: last.consumable_id } : null };
}

export async function getConsumable(householdId: string, consumableId: string): Promise<Consumable> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_consumable', { p_household_id: householdId, p_consumable_id: consumableId });
  if (error) throw error;
  const [row] = (data ?? []) as Consumable[];
  if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
  return row;
}

export async function listConsumableReplacements(householdId: string, consumableId: string): Promise<ConsumableReplacement[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_consumable_replacements', {
    p_household_id: householdId, p_consumable_id: consumableId, p_limit: 50,
  });
  if (error) throw error;
  return (data ?? []) as ConsumableReplacement[];
}

type ConsumableValues = { householdId: string } & ConsumableDraft;
const fields = (input: ConsumableValues) => ({
  p_item_id: input.item?.id ?? null, p_name: input.name.trim(), p_last_replaced_on: input.lastReplacedOn.trim(),
  p_cycle_value: Number(input.cycleValue), p_cycle_unit: input.cycleUnit, p_next_replace_on: nullable(input.nextReplaceOn),
  p_assignee_id: input.assignee, p_reminders: [...new Set(input.reminders)].sort((a, b) => a - b),
  p_model_number: nullable(input.modelNumber), p_purchase_url: nullable(input.purchaseUrl), p_description: nullable(input.description),
});
export type ConsumableReceipt = { household_id: string; consumable_id: string; version: number; next_replace_on: string };

/** CNS002_BTN_Save (create): the next date and the reminders are booked by the server. */
export async function createConsumable(input: ConsumableValues, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('create_consumable', { p_request_id: requestId, p_household_id: input.householdId, ...fields(input) });
  if (error) throw error;
  return data as ConsumableReceipt & { round: number; reminders_scheduled: number };
}

/** CNS-002 EDIT with the version read. */
export async function updateConsumable(input: ConsumableValues & { consumableId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('update_consumable', {
    p_request_id: requestId, p_household_id: input.householdId, p_consumable_id: input.consumableId,
    p_expected_version: input.expectedVersion, ...fields(input),
  });
  if (error) throw error;
  return data as ConsumableReceipt & { rescheduled: boolean };
}

/** CNS001_BTN_Complete / CNS003_BTN_Replace: closes the round shown with the actual date (TC-009, TC-010). */
export async function replaceConsumable(input: { householdId: string; consumableId: string; expectedRound: number; replacedOn: string }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('replace_consumable', {
    p_request_id: requestId, p_household_id: input.householdId, p_consumable_id: input.consumableId,
    p_expected_round: input.expectedRound, p_replaced_on: input.replacedOn,
  });
  if (error) throw error;
  return data as ConsumableReceipt & { replacement_id: string; round: number; replaced_on: string; reminders_scheduled: number };
}

/** CNS003_BTN_Delete: logical delete; history stays and pending reminders are cancelled. */
export async function deleteConsumable(input: { householdId: string; consumableId: string; expectedVersion: number }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('delete_consumable', {
    p_request_id: requestId, p_household_id: input.householdId, p_consumable_id: input.consumableId, p_expected_version: input.expectedVersion,
  });
  if (error) throw error;
  return data as { household_id: string; consumable_id: string; version: number; deleted: boolean; reminders_cancelled: number };
}
