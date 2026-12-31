import { randomUUID } from 'expo-crypto';
import { consumableStatusLabels, dDay, shopSearchWords } from '@/features/consumables/consumables';
import { memberLabel } from '@/features/household/members';
import { supabase } from '@/lib/supabase';
import { formatDay, householdToday } from '@/shared/dates';
import { commonErrorMessage, errorCode, errorText, isStaleError } from '@/shared/errors';

/**
 * S23-G: a consumable whose replacement is near or past. It is on the list by itself until someone says its part is
 * bought for this `round`; once the consumable is replaced the next round asks again.
 */
export type ShoppingSupply = {
  consumable_id: string; round: number; title: string; item_name: string; days_left: number;
  status: 'DUE_SOON' | 'OVERDUE'; model_number: string | null; purchase_url: string | null;
};
/** A line someone wrote down, still to buy. `created_by` is null when they are no longer in the household. */
export type ShoppingItem = { id: string; title: string; created_by: string | null };
/**
 * Bought in the last seven days: a written line, or with `consumable_id` a consumable's part. `stored` (S24-B): whether
 * a written line was put in the fridge since it was bought; missing for a part, and when the server does not say.
 */
export type BoughtItem = {
  id: string; title: string; consumable_id: string | null; bought_by: string | null; bought_at: string; stored?: boolean;
};
/** `supplies` by replacement date, `items` oldest first, `bought` latest first. */
export type ShoppingList = { supplies: ShoppingSupply[]; items: ShoppingItem[]; bought: BoughtItem[] };
/** What the app keeps of a command's answer: the stored line's id ('' when the server did not say). */
export type ShoppingReceipt = { id: string };

export const shoppingTitleLimit = 60;
/** How many lines may wait to be bought at a time. */
export const shoppingListLimit = 100;
/** How many bought lines the server lists. */
export const boughtListLimit = 30;
/** One per command: a retry of the same command keeps it (`requestFor`), so the server answers it once. */
export const createShoppingRequestId = () => randomUUID();

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const whole = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null);
const moment = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : '');
// Anything but nothing can be asked for a field; a value of another kind has none of the ones looked for.
const record = (value: unknown) => (value ?? {}) as Record<string, unknown>;
const rows = (value: unknown) => (Array.isArray(value) ? value.map(record) : []);

/**
 * The server's list as the app uses it. A row the screen could not show or act on is left out: one without its id or
 * title, a part without its round, days or a due status, a bought line without the moment it was bought.
 */
export function parseShoppingList(value: unknown): ShoppingList {
  const list = record(value);
  const supplies = rows(list.supplies).flatMap((row): ShoppingSupply[] => {
    const round = whole(row.round);
    const daysLeft = whole(row.days_left);
    const status = row.status === 'DUE_SOON' || row.status === 'OVERDUE' ? row.status : null;
    return text(row.consumable_id) && text(row.title) && round !== null && round > 0 && daysLeft !== null && status ? [{
      consumable_id: text(row.consumable_id), round, title: text(row.title), item_name: text(row.item_name), days_left: daysLeft, status,
      model_number: text(row.model_number) || null, purchase_url: text(row.purchase_url) || null,
    }] : [];
  });
  const items = rows(list.items).flatMap((row): ShoppingItem[] => (text(row.id) && text(row.title)
    ? [{ id: text(row.id), title: text(row.title), created_by: text(row.created_by) || null }] : []));
  const bought = rows(list.bought).flatMap((row): BoughtItem[] => (text(row.id) && text(row.title) && moment(row.bought_at) ? [{
    id: text(row.id), title: text(row.title), consumable_id: text(row.consumable_id) || null, bought_by: text(row.bought_by) || null,
    bought_at: moment(row.bought_at), stored: typeof row.stored === 'boolean' ? row.stored : undefined,
  }] : []));
  return { supplies, items, bought };
}
export const parseShoppingReceipt = (value: unknown): ShoppingReceipt => ({ id: text(record(value).id) });

/*
 * What a command did, applied to the list on screen so it shows before the list is read again (`useLoaded().change`).
 * Each gives the list back as it was when it already says so.
 */
/** A line just written down: at the end, where the newest is listed. */
export const withAdded = (list: ShoppingList, item: ShoppingItem): ShoppingList =>
  (list.items.some((line) => line.id === item.id) ? list : { ...list, items: [...list.items, item] });
/** Bought just now: the line, or the consumable's part, leaves what is to buy and heads what was bought. */
export const withBought = (list: ShoppingList, bought: BoughtItem): ShoppingList => ({
  supplies: list.supplies.filter((supply) => supply.consumable_id !== bought.consumable_id),
  items: list.items.filter((line) => line.id !== bought.id),
  bought: [bought, ...list.bought.filter((line) => line.id !== bought.id)],
});
/**
 * Put back: it leaves what was bought. A written line waits again, at the end and without its writer until the list
 * is read again; a consumable's part comes back with that read, as the consumable asks for it again.
 */
export function withReturned(list: ShoppingList, id: string): ShoppingList {
  const line = list.bought.find((entry) => entry.id === id);
  if (!line) return list;
  const bought = list.bought.filter((entry) => entry.id !== id);
  return line.consumable_id || list.items.some((entry) => entry.id === id) ? { ...list, bought }
    : { ...list, bought, items: [...list.items, { id, title: line.title, created_by: null }] };
}
/** Taken off the list: the line no longer waits. */
export const withRemoved = (list: ShoppingList, id: string): ShoppingList =>
  (list.items.some((line) => line.id === id) ? { ...list, items: list.items.filter((line) => line.id !== id) } : list);

/** Put in the fridge: the bought line says so and is not offered again. */
export const withStored = (list: ShoppingList, id: string): ShoppingList =>
  ({ ...list, bought: list.bought.map((line) => (line.id === id ? { ...line, stored: true } : line)) });

/** How many things wait to be bought: the parts of consumables and the written lines. */
export const waitingCount = (list: Pick<ShoppingList, 'supplies' | 'items'>) => list.supplies.length + list.items.length;

/** What a part is for and how soon, e.g. "거실 정수기 · 교체 임박 · D-3 · 규격 F-123". */
export const supplyDetail = (supply: Pick<ShoppingSupply, 'item_name' | 'status' | 'days_left' | 'model_number'>) =>
  [supply.item_name, consumableStatusLabels[supply.status], dDay(supply.days_left), supply.model_number && `규격 ${supply.model_number}`]
    .filter(Boolean).join(' · ');
/** Who wrote a line down, or '' when they are no longer in the household. */
export const itemDetail = (item: Pick<ShoppingItem, 'created_by'>, me: string | undefined, names?: ReadonlyMap<string, string>) =>
  (item.created_by ? `적은 사람: ${memberLabel(item.created_by, me, names)}` : '');
/** Who bought it, while they are in the household, on which household day, and whether it is in the fridge, e.g. "산 사람: 엄마 · 어제". */
export const boughtDetail = (
  item: Pick<BoughtItem, 'bought_by' | 'bought_at' | 'stored'>, me: string | undefined, today: string, names?: ReadonlyMap<string, string>,
) => [item.bought_by && `산 사람: ${memberLabel(item.bought_by, me, names)}`, formatDay(householdToday(new Date(item.bought_at)), today),
  item.stored && '냉장고에 넣음'].filter(Boolean).join(' · ');
/** What a shop search looks for: the part's name with its size or model (S22-K). */
export const supplySearchWords = (supply: Pick<ShoppingSupply, 'title' | 'model_number'>) =>
  shopSearchWords({ name: supply.title, model_number: supply.model_number });
/**
 * The saved purchase link when the list can offer it: an https address. A plain http one is opened from the
 * consumable's own screen, which says what to check first (CNS002_PurchaseUrl).
 */
export const supplyLink = (supply: Pick<ShoppingSupply, 'purchase_url'>) =>
  (supply.purchase_url && /^https:\/\//i.test(supply.purchase_url.trim()) ? supply.purchase_url.trim() : null);

const briefLength = 10;
/** A name cut short to fit a line with others. */
export const brief = (title: string) => {
  const letters = [...title];
  return letters.length > briefLength ? `${letters.slice(0, briefLength).join('')}…` : title;
};
/** Several names in a line, e.g. "정수기 필터, 우유 외 2개": the first two, long ones cut short. */
export function briefList(titles: readonly string[]) {
  const more = titles.length - 2;
  return `${titles.slice(0, 2).map(brief).join(', ')}${more > 0 ? ` 외 ${more}개` : ''}`;
}
/** The second line of the home row, e.g. "살 것 4개 · 정수기 필터, 우유 외 2개". */
export function shoppingRowDetail(list: Pick<ShoppingList, 'supplies' | 'items'>) {
  const titles = [...list.supplies, ...list.items].map((entry) => entry.title);
  if (!titles.length) return '살 것이 없어요. 필요한 것을 적어 두세요';
  return `살 것 ${titles.length}개 · ${briefList(titles)}`;
}

/**
 * A title as it is kept (one line without the blanks around it), or what is wrong with it. `noun` is what the line is
 * called; it ends in a closed syllable ("살 것", "이름"), as the words after it need.
 */
export function checkTitle(value: string, noun: string): { title: string; error?: undefined } | { title?: undefined; error: string } {
  const title = value.trim();
  if (!title) return { error: `${noun}을 적어 주세요.` };
  const letters = [...title];
  // Line breaks, tabs and other control characters: the server keeps a line to one line.
  if (letters.some((letter) => { const code = letter.codePointAt(0) ?? 0; return code < 0x20 || (code >= 0x7f && code <= 0x9f); })) {
    return { error: `${noun}은 한 줄로 적어 주세요.` };
  }
  if (letters.length > shoppingTitleLimit) return { error: `${noun}은 ${shoppingTitleLimit}자까지 적을 수 있어요.` };
  return { title };
}
export const checkShoppingTitle = (value: string) => checkTitle(value, '살 것');

export function shoppingErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'ALREADY_LISTED') return '이미 살 것에 있어요.';
  if (message === 'LIST_FULL') return `살 것은 ${shoppingListLimit}개까지 둘 수 있어요. 산 것을 표시하거나 지운 뒤에 다시 시도해 주세요.`;
  if (message === 'ALREADY_BOUGHT') return '다른 가족이 먼저 샀다고 표시했어요. 목록을 새로 확인해 주세요.';
  if (message === 'NOT_BOUGHT') return '이미 살 것으로 돌아가 있어요. 목록을 새로 확인해 주세요.';
  if (message === 'ROUND_CHANGED') return '그사이 소모품을 교체했어요. 목록을 새로 확인해 주세요.';
  if (code === 'PT404') return '목록에 없는 항목이에요. 이미 지워졌어요.';
  if (code === '22023') return '살 것 이름을 확인해 주세요.';
  if (code === '42501') return '이 가족 공간의 장보기 목록을 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  return '장보기 목록을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
export const isStaleShoppingError = isStaleError;

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export async function getShoppingList(householdId: string): Promise<ShoppingList> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_shopping_list', { p_household_id: householdId });
  if (error) throw error;
  return parseShoppingList(data);
}

export async function addShoppingItem(input: { householdId: string; title: string }, requestId: string): Promise<ShoppingReceipt> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('add_shopping_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_title: input.title,
  });
  if (error) throw error;
  return parseShoppingReceipt(data);
}

export async function buyShoppingItem(input: { householdId: string; itemId: string }, requestId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('buy_shopping_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId,
  });
  if (error) throw error;
}

/** The part of a consumable is bought for the round shown; the receipt's id is the mark to put back. */
export async function buyConsumableSupply(
  input: { householdId: string; consumableId: string; round: number }, requestId: string,
): Promise<ShoppingReceipt> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('buy_consumable_supply', {
    p_request_id: requestId, p_household_id: input.householdId, p_consumable_id: input.consumableId, p_round: input.round,
  });
  if (error) throw error;
  return parseShoppingReceipt(data);
}

export async function returnShoppingItem(input: { householdId: string; itemId: string }, requestId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('return_shopping_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId,
  });
  if (error) throw error;
}

export async function removeShoppingItem(input: { householdId: string; itemId: string }, requestId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('remove_shopping_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId,
  });
  if (error) throw error;
}
