import { randomUUID } from 'expo-crypto';
import { brief, checkTitle, shoppingListLimit } from '@/features/shopping/shopping';
import { supabase } from '@/lib/supabase';
import { addDays, addMonths, daysBetween, dDay, formatDay, householdToday, isCalendarDate } from '@/shared/dates';
import { commonErrorMessage, errorCode, errorText, isStaleError } from '@/shared/errors';
import type { DayPreset } from '@/shared/ui/DateField';
import { keepsFor, suggestDay, type Suggestion } from './foodGuide';

/** S24-B: the fridge, the freezer, or outside both. */
export type FridgePlace = 'FRIDGE' | 'FREEZER' | 'PANTRY';
export const fridgePlaces: readonly { value: FridgePlace; label: string; emoji: string }[] = [
  { value: 'FRIDGE', label: '냉장', emoji: '🧊' }, { value: 'FREEZER', label: '냉동', emoji: '❄️' }, { value: 'PANTRY', label: '실온', emoji: '🥫' },
];
const placeOf = (value: unknown) => fridgePlaces.find((place) => place.value === value);
/**
 * Food the household has. `days_left` until its use-by date, below zero when past; both null when none was given.
 * S24-J-A: `suggested` says that the date is a recommended one, not a printed one, and `days_kept` how many days ago it
 * was put in (null when the server does not say). S24-K-B: `bought_on` is the day it was bought, null when nobody said.
 */
export type FridgeItem = {
  id: string; title: string; place: FridgePlace; use_by: string | null; days_left: number | null; version: number; suggested: boolean; days_kept: number | null;
  bought_on: string | null;
};
/**
 * What a form holds: the date is text, empty for none. While `suggested`, it is the one recommended for the name, the
 * place and the day it was bought (`boughtOn`, null when nobody knows), if any.
 */
export type FridgeDraft = { title: string; place: FridgePlace; useBy: string; suggested: boolean; boughtOn: string | null };
/** What is sent: a kept title, and a date or none. */
export type FridgeFood = { title: string; place: FridgePlace; useBy: string | null; suggested: boolean; boughtOn: string | null };
/** What became of asking to buy it again: written on the shopping list, waiting there already, or not asked. */
export type BuyAgain = 'ADDED' | 'ALREADY' | null;

/** How many things the server keeps for a household. */
export const fridgeLimit = 200;
/** From this many days before its date food is among what to eat first. */
export const soonDays = 3;
export const createFridgeRequestId = () => randomUUID();
export const emptyDraft = (place: FridgePlace = 'FRIDGE', today = householdToday()): FridgeDraft => ({ title: '', place, useBy: '', suggested: true, boughtOn: today });
export const draftOf = (item: FridgeItem): FridgeDraft => ({ title: item.title, place: item.place, useBy: item.use_by ?? '', suggested: item.suggested, boughtOn: item.bought_on });

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const whole = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null);
const dayOf = (value: unknown) => (isCalendarDate(text(value)) ? text(value) : null);
const record = (value: unknown) => (value ?? {}) as Record<string, unknown>;

/** The server's list as the app uses it. A row the screen could not show or act on is left out. */
export function parseFridge(value: unknown): FridgeItem[] {
  const rows = record(value).items;
  return (Array.isArray(rows) ? rows.map(record) : []).flatMap((row): FridgeItem[] => {
    const place = placeOf(row.place);
    const version = whole(row.version);
    if (!text(row.id) || !text(row.title) || !place || version === null) return [];
    const useBy = dayOf(row.use_by);
    const daysLeft = whole(row.days_left);
    const daysKept = whole(row.days_kept);
    return [{ id: text(row.id), title: text(row.title), place: place.value, version,
      use_by: daysLeft === null ? null : useBy, days_left: useBy === null ? null : daysLeft,
      suggested: row.suggested === true && useBy !== null && daysLeft !== null, days_kept: daysKept === null ? null : Math.max(0, daysKept),
      bought_on: dayOf(row.bought_on) }];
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

/** S24-K-A: the parts of the list, by how soon the food should be eaten. The words say it; the color only repeats them. */
export type FridgeGroup = 'PAST' | 'SOON' | 'LATER' | 'NONE';
export const fridgeGroups: readonly { value: FridgeGroup; emoji: string; title: string }[] = [
  { value: 'PAST', emoji: '🔴', title: '날짜가 지났어요' }, { value: 'SOON', emoji: '🟠', title: '먼저 드세요' },
  { value: 'LATER', emoji: '🟢', title: '아직 넉넉해요' }, { value: 'NONE', emoji: '⚪', title: '날짜가 없어요' },
];
type Dated = Pick<FridgeItem, 'use_by' | 'days_left' | 'suggested'>;
/** A recommended date is a guess: once it has passed the food is to be looked at first, not called out of date. */
export function groupOf(item: Pick<Dated, 'days_left' | 'suggested'>): FridgeGroup {
  if (item.days_left === null) return 'NONE';
  if (item.days_left < 0 && !item.suggested) return 'PAST';
  return item.days_left <= soonDays ? 'SOON' : 'LATER';
}
/** Its date, printed or recommended, is behind us: it may have been thrown away rather than eaten. */
export const isOver = (item: Pick<Dated, 'days_left'>) => item.days_left !== null && item.days_left < 0;
/** The mark beside the name of what is past its date or near it: "2일 지남", "오늘까지", "권장 D-2", "권장 날짜 2일 지남"; '' for the rest. */
export function badgeText(item: Pick<Dated, 'days_left' | 'suggested'>) {
  const group = groupOf(item);
  if (item.days_left === null || group === 'LATER') return '';
  if (item.days_left < 0) return `${item.suggested ? '권장 날짜 ' : ''}${-item.days_left}일 지남`;
  return `${item.suggested ? '권장 ' : ''}${item.days_left === 0 ? '오늘까지' : dDay(item.days_left)}`;
}
/**
 * What the second line of a row says of its date. The mark beside the name already says how near a date is and whether it
 * is a recommended one, so here is only the day; for what is further off, which has no mark, all of it.
 */
export function untilText(item: Dated, today = householdToday()) {
  if (item.use_by === null || item.days_left === null || item.days_left === 0) return '';
  if (item.days_left < 0 && item.suggested) return '상태를 확인하세요';
  const until = `${formatDay(item.use_by, today)}까지`;
  return groupOf(item) === 'LATER' ? `${item.suggested ? '권장 ' : ''}${until} · ${dDay(item.days_left)}` : until;
}
/** S24-K-B: a vegetable or fruit without a date whose day nobody said: with that day there would be a recommended one. */
export const lacksDay = (item: Pick<FridgeItem, 'title' | 'place' | 'use_by' | 'bought_on'>) =>
  item.use_by === null && item.bought_on === null && keepsFor(item.title, item.place) !== null;
/** For what has no date: how long ago it was bought or, when nobody said, put in, once that is a day. */
function keptText(item: FridgeItem, today: string) {
  if (item.use_by !== null) return '';
  const days = item.bought_on === null ? item.days_kept ?? 0 : daysBetween(item.bought_on, today);
  const since = days > 0 ? `${item.bought_on === null ? '넣은' : '산'} 지 ${days}일` : '';
  return [since, lacksDay(item) ? '산 날 모름' : ''].filter(Boolean).join(' · ');
}
export const placeLabel = (place: FridgePlace) => placeOf(place)!.label;
export const placeEmoji = (place: FridgePlace) => placeOf(place)!.emoji;
/** The second line of a row: where it is, and until when or since when. */
export const fridgeDetail = (item: FridgeItem, today = householdToday()) => [placeLabel(item.place), untilText(item, today), keptText(item, today)].filter(Boolean).join(' · ');

/** How many things are past their date, and how many should be eaten first. */
export type FridgeCounts = { past: number; soon: number };
export function fridgeCounts(items: readonly FridgeItem[]): FridgeCounts {
  const groups = items.map(groupOf);
  return { past: groups.filter((group) => group === 'PAST').length, soon: groups.filter((group) => group === 'SOON').length };
}
/** "날짜 지난 것 1개 · 먼저 먹을 것 2개", or '' when there is neither. */
export const countsText = ({ past, soon }: FridgeCounts) =>
  [past > 0 && `날짜 지난 것 ${past}개`, soon > 0 && `먼저 먹을 것 ${soon}개`].filter(Boolean).join(' · ');
/** The second line of the home row: the counts and the first two by name, or '' when nothing needs eating soon. */
export function fridgeRowDetail(items: readonly FridgeItem[]) {
  const titles = fridgeGroups.slice(0, 2).flatMap(({ value }) => items.filter((item) => groupOf(item) === value)).map((item) => item.title);
  if (!titles.length) return '';
  const more = titles.length - 2;
  return `${countsText(fridgeCounts(items))} · ${titles.slice(0, 2).map(brief).join(', ')}${more > 0 ? ` 외 ${more}개` : ''}`;
}

/** Quick dates for food; the printed one is picked in the calendar. */
export const foodDays = (today: string): DayPreset[] => [
  { label: '내일', day: addDays(today, 1) }, { label: '3일 뒤', day: addDays(today, 3) },
  { label: '일주일 뒤', day: addDays(today, 7) }, { label: '한 달 뒤', day: addMonths(today, 1) },
];

/** Stands for the answer '모르겠어요' among the days. */
export const notKnown = 'NOT_KNOWN';
/**
 * S24-K-B: the answers to '언제 샀어요?'. Few, as nobody remembers a day exactly: '2~3일 전' is counted as three, since food
 * is better looked at a day early. A day that was recorded or said before (`said`) is among them: as the answer it falls
 * under, or as one of its own.
 */
export function boughtChoices(today: string, said: readonly (string | null)[] = []): { value: string; label: string }[] {
  const days = [...new Set(said)].filter((day) => day !== null);
  const twoAgo = addDays(today, -2);
  const choices = [
    { label: '오늘', value: today }, { label: '어제', value: addDays(today, -1) },
    { label: '2~3일 전', value: days.includes(twoAgo) ? twoAgo : addDays(today, -3) }, { label: '일주일 전', value: addDays(today, -7) },
  ];
  const others = days.filter((day) => !choices.some(({ value }) => value === day)).map((day) => ({ label: formatDay(day, today), value: day }));
  return [...choices, ...others, { label: '모르겠어요', value: notKnown }];
}

/** What is wrong with a date as typed; nothing when there is none. */
export function wrongUseBy(value: string): string | undefined {
  const useBy = value.trim();
  return !useBy || (isCalendarDate(useBy) && useBy >= '2000-01-01' && useBy <= '2100-12-31') ? undefined : '소비기한은 2026-12-31처럼 적어 주세요.';
}
/** The day recommended for what a form holds. */
export const draftSuggestion = ({ title, place, boughtOn }: FridgeDraft) => suggestDay(title, place, boughtOn);
/**
 * A form after a change. The recommended date follows the name, the place and the day it is worked out from (`suggest`),
 * until the person gives or takes out a date: that one stays. Giving the recommended one again follows it again, and so
 * does saying the day it was bought while there is no date.
 */
export function changeDraft(draft: FridgeDraft, part: Partial<Omit<FridgeDraft, 'suggested'>>, suggest: (draft: FridgeDraft) => Suggestion | null): FridgeDraft {
  const next = { ...draft, ...part };
  const day = suggest(next)?.day ?? '';
  if (part.useBy !== undefined) return { ...next, suggested: !!day && part.useBy === day };
  const follows = draft.suggested || (part.boughtOn !== undefined && !draft.useBy.trim());
  return follows ? { ...next, useBy: day, suggested: true } : next;
}
/**
 * The recommended date of a kept item. Its own, while nothing it was worked out from is changed; then the one for what it
 * is now. Where the day it was bought is not known there is only its own, and only while it is where it was put.
 */
export const keptSuggestion = (item: FridgeItem) => (draft: FridgeDraft): Suggestion | null => {
  const own = item.suggested && item.use_by !== null && draft.place === item.place && draft.boughtOn === item.bought_on ? { days: null, day: item.use_by } : null;
  return own && draft.title.trim() === item.title ? own : draftSuggestion(draft) ?? own;
};

/** What a form holds as it is sent, or what is wrong with each field. */
export function checkFridgeDraft(draft: FridgeDraft): { food: FridgeFood; errors?: undefined } | { food?: undefined; errors: { title?: string; useBy?: string } } {
  const checked = checkTitle(draft.title, '이름');
  const wrongDay = wrongUseBy(draft.useBy);
  if (checked.error !== undefined || wrongDay) return { errors: { title: checked.error, useBy: wrongDay } };
  const useBy = draft.useBy.trim() || null;
  return { food: { title: checked.title, place: draft.place, useBy, suggested: draft.suggested && useBy !== null, boughtOn: draft.boughtOn } };
}
/** Added to what is said when a server from before could not keep a recommended date. */
export const undatedText = (food: Pick<FridgeFood, 'suggested'>, item: FridgeItem | null) =>
  (food.suggested && item && !item.use_by ? '. 권장 날짜는 서버를 업데이트한 뒤부터 저장돼요.' : '');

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

/** What became of one thing: put in, in the fridge already since it was bought (ALREADY), or not bought any more (GONE). */
export type PutAnswer = { shoppingItemId: string | null; outcome: 'PUT' | 'ALREADY' | 'GONE'; item: FridgeItem | null };
type BoughtFood = FridgeFood & { shoppingItemId?: string };

/** The answer's entries, in the order sent. One the app cannot read counts as put in: the next read shows what is there. */
const parsePutAnswers = (value: unknown, foods: readonly BoughtFood[]): PutAnswer[] => {
  const entries = record(value).items;
  return foods.map((food, index) => {
    const entry = record(Array.isArray(entries) ? entries[index] : null);
    const outcome = entry.outcome === 'ALREADY' || entry.outcome === 'GONE' ? entry.outcome : 'PUT';
    return { shoppingItemId: food.shoppingItemId ?? null, outcome, item: outcome === 'PUT' ? parseFridgeReceipt(entry) : null };
  });
};
/** Another request of the same command: the same each time it is sent again. */
const partOf = (requestId: string, index: number) =>
  `${requestId.slice(0, 24)}${((parseInt(requestId.slice(24), 16) + index + 1) % 2 ** 48).toString(16).padStart(12, '0')}`;
/**
 * A server before migration 48: one at a time, as before it. It could not say that a date is a recommended one, so such
 * a date is left out rather than kept as if it were printed.
 */
async function putOneByOne(householdId: string, foods: readonly BoughtFood[], requestId: string): Promise<PutAnswer[]> {
  const answers: PutAnswer[] = [];
  for (const [index, food] of foods.entries()) {
    const shoppingItemId = food.shoppingItemId ?? null;
    try {
      const item = await addPrinted({ ...food, householdId, useBy: food.suggested ? null : food.useBy }, partOf(requestId, index));
      answers.push({ shoppingItemId, outcome: 'PUT', item });
    } catch (error) {
      const outcome = errorText(error) === 'ALREADY_STORED' ? 'ALREADY' : errorText(error) === 'NOT_BOUGHT' || errorCode(error) === 'PT404' ? 'GONE' : null;
      if (!outcome) throw error;
      answers.push({ shoppingItemId, outcome, item: null });
    }
  }
  return answers;
}
/** S24-J-A: puts in everything at once. What the family dealt with meanwhile is passed over and does not stop the rest. */
export async function putFridgeItems(input: { householdId: string; foods: readonly BoughtFood[] }, requestId: string): Promise<PutAnswer[]> {
  const { data, error } = await requireSupabase().rpc('add_fridge_items', {
    p_request_id: requestId, p_household_id: input.householdId,
    p_items: input.foods.map((food) => ({ shopping_item_id: food.shoppingItemId ?? null, title: food.title, place: food.place, use_by: food.useBy, suggested: food.suggested,
      bought_on: food.boughtOn })),
  });
  if (errorCode(error) === 'PGRST202') return putOneByOne(input.householdId, input.foods, requestId);
  if (error) throw error;
  return parsePutAnswers(data, input.foods);
}

/** With `shoppingItemId` it is what was bought on that line, which is then marked as put away. */
export async function addFridgeItem(input: BoughtFood & { householdId: string }, requestId: string): Promise<FridgeItem | null> {
  if (!input.suggested && input.boughtOn === null) return addPrinted(input, requestId);
  const { householdId, ...food } = input;
  const [answer] = await putFridgeItems({ householdId, foods: [food] }, requestId);
  if (answer.outcome !== 'PUT') throw Object.assign(new Error(answer.outcome === 'ALREADY' ? 'ALREADY_STORED' : 'NOT_BOUGHT'), { code: 'PT409' });
  return answer.item;
}
/** The command of S24-B-A, which knows only a printed date or none, and no day of buying. */
async function addPrinted(input: Omit<BoughtFood, 'suggested' | 'boughtOn'> & { householdId: string }, requestId: string): Promise<FridgeItem | null> {
  const { data, error } = await requireSupabase().rpc('add_fridge_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_title: input.title, p_place: input.place, p_use_by: input.useBy,
    p_shopping_item_id: input.shoppingItemId ?? null,
  });
  if (error) throw error;
  return parseFridgeReceipt(data);
}

/** `recommended` is the recommended date the thing already has, or null. */
export async function updateFridgeItem(
  input: FridgeFood & { householdId: string; itemId: string; version: number; recommended: string | null }, requestId: string,
): Promise<FridgeItem | null> {
  const send = (part: object) => requireSupabase().rpc('update_fridge_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId, p_expected_version: input.version,
    p_title: input.title, p_place: input.place, p_use_by: input.useBy, ...part,
  });
  let { data, error } = await send({ p_suggested: input.suggested, p_bought_on: input.boughtOn });
  // A server before migration 50 takes any other date than the one it has for a printed one: a new recommended one is left out.
  if (errorCode(error) === 'PGRST202') ({ data, error } = await send(input.suggested && input.useBy !== input.recommended ? { p_use_by: null } : {}));
  if (error) throw error;
  return parseFridgeReceipt(data);
}

/**
 * S24-S: a kept item that is several things becomes them: the others are put in and the item is then the first of them,
 * so nothing is lost when it stops on the way. Sent again with the same request it does each of the two once.
 * `parted` is false when someone else changed or took out the item meanwhile: it is then as they left it.
 */
export async function splitFridgeItem(
  input: { householdId: string; item: Pick<FridgeItem, 'id' | 'version' | 'use_by' | 'suggested'>; foods: readonly FridgeFood[] }, requestId: string,
): Promise<{ parted: boolean; first: FridgeItem | null; others: (FridgeItem | null)[] }> {
  const { householdId, item: { id, version, use_by, suggested }, foods: [food, ...rest] } = input;
  const others = (await putFridgeItems({ householdId, foods: rest }, requestId)).map((answer) => answer.item);
  try {
    const first = await updateFridgeItem({ householdId, itemId: id, version, recommended: suggested ? use_by : null, ...food }, requestId);
    return { parted: true, first, others };
  } catch (error) {
    if (!isStaleError(error)) throw error;
    return { parted: false, first: null, others };
  }
}

/**
 * It leaves the fridge; with `buyAgain` its name goes on the shopping list in the same step, and with `thrownAway` it is
 * remembered as thrown away (S24-N, waste.ts).
 */
export async function finishFridgeItem(input: { householdId: string; itemId: string; buyAgain: boolean; thrownAway: boolean }, requestId: string): Promise<BuyAgain> {
  const send = (part: object) => requireSupabase().rpc('finish_fridge_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId, p_buy_again: input.buyAgain, ...part,
  });
  let { data, error } = await send(input.thrownAway ? { p_thrown_away: true } : {});
  // A server before migration 52 cannot remember it; the food leaves the fridge all the same.
  if (input.thrownAway && errorCode(error) === 'PGRST202') ({ data, error } = await send({}));
  if (error) throw error;
  const listed = record(data).shopping;
  return listed === 'ADDED' || listed === 'ALREADY' ? listed : null;
}
