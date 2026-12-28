import { randomUUID } from 'expo-crypto';
import { checkTitle, shoppingListLimit } from '@/features/shopping/shopping';
import { supabase } from '@/lib/supabase';
import { addDays, addMonths, daysBetween, dDay, formatDay, householdToday, isCalendarDate } from '@/shared/dates';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';
import type { DayPreset } from '@/shared/ui/DateField';

/** S24-B: the fridge, the freezer, or outside both. */
export type FridgePlace = 'FRIDGE' | 'FREEZER' | 'PANTRY';
export const fridgePlaces: readonly { value: FridgePlace; label: string; emoji: string }[] = [
  { value: 'FRIDGE', label: '냉장', emoji: '🥬' }, { value: 'FREEZER', label: '냉동', emoji: '❄️' }, { value: 'PANTRY', label: '실온', emoji: '🥫' },
];
const placeOf = (value: unknown) => fridgePlaces.find((place) => place.value === value);
/** Food the household has. `days_left` until its use-by date, below zero when past; both null when none was given. */
export type FridgeItem = { id: string; title: string; place: FridgePlace; use_by: string | null; days_left: number | null; version: number };
/** What a form holds: the date is text, empty for none. */
export type FridgeDraft = { title: string; place: FridgePlace; useBy: string };
/** What is sent: a kept title, and a date or none. */
export type FridgeFood = { title: string; place: FridgePlace; useBy: string | null };
/** What became of asking to buy it again: written on the shopping list, waiting there already, or not asked. */
export type BuyAgain = 'ADDED' | 'ALREADY' | null;

/** How many things the server keeps for a household. */
export const fridgeLimit = 200;
/** From this many days before its date food is marked as urgent. */
export const soonDays = 3;
export const createFridgeRequestId = () => randomUUID();
export const emptyDraft = (place: FridgePlace = 'FRIDGE'): FridgeDraft => ({ title: '', place, useBy: '' });
export const draftOf = (item: FridgeItem): FridgeDraft => ({ title: item.title, place: item.place, useBy: item.use_by ?? '' });

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const whole = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null);
const record = (value: unknown) => (value ?? {}) as Record<string, unknown>;

/** The server's list as the app uses it. A row the screen could not show or act on is left out. */
export function parseFridge(value: unknown): FridgeItem[] {
  const rows = record(value).items;
  return (Array.isArray(rows) ? rows.map(record) : []).flatMap((row): FridgeItem[] => {
    const place = placeOf(row.place);
    const version = whole(row.version);
    if (!text(row.id) || !text(row.title) || !place || version === null) return [];
    const useBy = isCalendarDate(text(row.use_by)) ? text(row.use_by) : null;
    const daysLeft = whole(row.days_left);
    return [{ id: text(row.id), title: text(row.title), place: place.value, version,
      use_by: daysLeft === null ? null : useBy, days_left: useBy === null ? null : daysLeft }];
  });
}
/** A command's answer as a row of the list, or null when it is not one: the next read shows it then. */
export function parseFridgeReceipt(value: unknown, today = householdToday()): FridgeItem | null {
  const row = record(value);
  const useBy = text(row.use_by);
  return parseFridge({ items: [{ ...row, days_left: isCalendarDate(useBy) ? daysBetween(today, useBy) : null }] })[0] ?? null;
}

/** As the server lists it: the soonest date first, then what has none; of one date in the order it already has. */
const inOrder = (items: FridgeItem[]) => [...items].sort((one, other) =>
  (one.use_by === other.use_by ? 0 : one.use_by === null ? 1 : other.use_by === null ? -1 : one.use_by < other.use_by ? -1 : 1));
/** What a command did, applied to the list on screen so it shows before the list is read again. */
export const withPut = (items: FridgeItem[], item: FridgeItem | null) =>
  (item && !items.some((entry) => entry.id === item.id) ? inOrder([...items, item]) : items);
export const withEdited = (items: FridgeItem[], item: FridgeItem | null) =>
  (item ? inOrder(items.map((entry) => (entry.id === item.id ? item : entry))) : items);
export const withFinished = (items: FridgeItem[], id: string) => items.filter((entry) => entry.id !== id);

/** "내일까지 · D-1", "오늘까지", "2일 지남", or '' without a date. The screen says above the list that this is the use-by date. */
export function untilText(item: Pick<FridgeItem, 'use_by' | 'days_left'>, today = householdToday()) {
  if (item.use_by === null || item.days_left === null) return '';
  if (item.days_left < 0) return `${-item.days_left}일 지남`;
  if (item.days_left === 0) return '오늘까지';
  return `${formatDay(item.use_by, today)}까지 · ${dDay(item.days_left)}`;
}
export const placeLabel = (place: FridgePlace) => placeOf(place)!.label;
export const placeEmoji = (place: FridgePlace) => placeOf(place)!.emoji;
/** The second line of a row: where it is and until when. */
export const fridgeDetail = (item: FridgeItem, today = householdToday()) => [placeLabel(item.place), untilText(item, today)].filter(Boolean).join(' · ');
export const isUrgent = (item: Pick<FridgeItem, 'days_left'>) => item.days_left !== null && item.days_left <= soonDays;

/** Quick dates for food; the printed one is picked in the calendar. */
export const foodDays = (today: string): DayPreset[] => [
  { label: '내일', day: addDays(today, 1) }, { label: '3일 뒤', day: addDays(today, 3) },
  { label: '일주일 뒤', day: addDays(today, 7) }, { label: '한 달 뒤', day: addMonths(today, 1) },
];

/** What a form holds as it is sent, or what is wrong with each field. */
export function checkFridgeDraft(draft: FridgeDraft): { food: FridgeFood; errors?: undefined } | { food?: undefined; errors: { title?: string; useBy?: string } } {
  const checked = checkTitle(draft.title, '이름');
  const useBy = draft.useBy.trim();
  const wrongDay = !!useBy && !(isCalendarDate(useBy) && useBy >= '2000-01-01' && useBy <= '2100-12-31');
  if (checked.error !== undefined || wrongDay) {
    return { errors: { title: checked.error, useBy: wrongDay ? '소비기한은 2026-12-31처럼 적어 주세요.' : undefined } };
  }
  return { food: { title: checked.title, place: draft.place, useBy: useBy || null } };
}

export function fridgeErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'ALREADY_STORED') return '다른 가족이 먼저 냉장고에 넣었어요.';
  if (message === 'NOT_BOUGHT') return '다시 살 것으로 돌아가 있어요. 목록을 새로 확인해 주세요.';
  if (message === 'FRIDGE_FULL') return `냉장고에는 ${fridgeLimit}개까지 적을 수 있어요. 다 먹은 것을 뺀 뒤에 다시 시도해 주세요.`;
  if (message === 'FRIDGE_ITEM_CHANGED') return '다른 가족이 먼저 고쳤어요. 바뀐 내용을 확인하고 다시 저장해 주세요.';
  if (message === 'LIST_FULL') return `살 것이 ${shoppingListLimit}개라 더 적을 수 없어요. '적지 않기'로 빼거나 장보기를 먼저 정리해 주세요.`;
  if (code === 'PT404') return '이미 없어진 것이에요. 다른 가족이 먼저 뺐을 수 있어요.';
  if (code === '22023') return '이름과 칸, 소비기한을 확인해 주세요.';
  if (code === '42501') return '이 가족 공간의 냉장고를 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  return '냉장고를 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export async function getFridge(householdId: string): Promise<FridgeItem[]> {
  const { data, error } = await requireSupabase().rpc('get_fridge', { p_household_id: householdId });
  if (error) throw error;
  return parseFridge(data);
}

/** With `shoppingItemId` it is what was bought on that line, which is then marked as put away. */
export async function addFridgeItem(
  input: FridgeFood & { householdId: string; shoppingItemId?: string }, requestId: string,
): Promise<FridgeItem | null> {
  const { data, error } = await requireSupabase().rpc('add_fridge_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_title: input.title, p_place: input.place, p_use_by: input.useBy,
    p_shopping_item_id: input.shoppingItemId ?? null,
  });
  if (error) throw error;
  return parseFridgeReceipt(data);
}

export async function updateFridgeItem(
  input: FridgeFood & { householdId: string; itemId: string; version: number }, requestId: string,
): Promise<FridgeItem | null> {
  const { data, error } = await requireSupabase().rpc('update_fridge_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId, p_expected_version: input.version,
    p_title: input.title, p_place: input.place, p_use_by: input.useBy,
  });
  if (error) throw error;
  return parseFridgeReceipt(data);
}

/** It leaves the fridge; with `buyAgain` its name goes on the shopping list in the same step. */
export async function finishFridgeItem(input: { householdId: string; itemId: string; buyAgain: boolean }, requestId: string): Promise<BuyAgain> {
  const { data, error } = await requireSupabase().rpc('finish_fridge_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId, p_buy_again: input.buyAgain,
  });
  if (error) throw error;
  const listed = record(data).shopping;
  return listed === 'ADDED' || listed === 'ALREADY' ? listed : null;
}
