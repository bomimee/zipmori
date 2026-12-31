import { supabase } from '@/lib/supabase';
import { errorCode, errorText, isStaleError } from '@/shared/errors';
import { briefList, removeShoppingItem, shoppingErrorMessage, type ShoppingList } from './shopping';

/*
 * S24-M: what the household often buys. The names are kept apart from what it has to buy now; the chosen ones are written
 * on the shopping list in one step (docs/SHOPPING_DB.md).
 */
export type Staple = { id: string; title: string };
/** What became of a name: written down, or it was waiting on the list already. */
export type AddedItem = { id: string; title: string; outcome: 'ADDED' | 'LISTED' };
/** How many names a household keeps, as the server counts them. */
export const stapleLimit = 100;
/** How many names of the shopping list are offered to be kept. */
const offerLimit = 12;

const record = (value: unknown) => (value ?? {}) as Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const named = (value: unknown) => (Array.isArray(value) ? value.map(record) : []).flatMap((row) =>
  (text(row.id) && text(row.title) ? [{ row, id: text(row.id), title: text(row.title) }] : []));
export const parseStaples = (value: unknown): Staple[] => named(record(value).items).map(({ id, title }) => ({ id, title }));
export const parseAdded = (value: unknown): AddedItem[] => named(record(value).items).map(({ row, id, title }) => ({ id, title, outcome: row.outcome === 'LISTED' ? 'LISTED' : 'ADDED' }));

/** Names are one whatever their capitals, as the server has it. */
const nameKey = (title: string) => title.trim().toLowerCase();
/** The kept names by whether they wait on the shopping list already. */
export function splitStaples(staples: readonly Staple[], list: Pick<ShoppingList, 'items'>) {
  const listed = new Set(list.items.map((item) => nameKey(item.title)));
  return { toPick: staples.filter((staple) => !listed.has(nameKey(staple.title))), listed: staples.filter((staple) => listed.has(nameKey(staple.title))) };
}
/** What someone wrote on the shopping list lately and is not kept yet: a name to keep need not be typed again. */
export function offeredStaples(staples: readonly Staple[], list: Pick<ShoppingList, 'items' | 'bought'>): string[] {
  const known = new Set(staples.map((staple) => nameKey(staple.title)));
  const written = [...list.items, ...list.bought.filter((line) => line.consumable_id === null)];
  return written.flatMap(({ title }) => {
    const key = nameKey(title);
    if (known.has(key)) return [];
    known.add(key);
    return [title];
  }).slice(0, offerLimit);
}

/** What writing several names did, e.g. "살 것에 3개를 적었어요: 우유, 휴지 외 1개". */
export function writtenNotice(items: readonly AddedItem[]): string {
  const added = items.filter((item) => item.outcome === 'ADDED').map((item) => item.title);
  if (!added.length) return '모두 이미 살 것에 있어요.';
  const waiting = items.length - added.length;
  return `${added.length === 1 ? `살 것에 적었어요: ${added[0]}` : `살 것에 ${added.length}개를 적었어요: ${briefList(added)}`}${
    waiting ? `. 이미 있던 ${waiting}개는 그대로예요.` : ''}`;
}

/** What parting a line did. `parted` is false when someone else bought it or took it off first. */
export function partedNotice(title: string, { parted, items }: { parted: boolean; items: readonly AddedItem[] }): string {
  if (!parted) return `원래 줄은 그사이 다른 가족이 샀거나 지웠으니 목록을 확인해 주세요: ${title}. ${writtenNotice(items)}`;
  const waiting = items.filter((item) => item.outcome === 'LISTED').length;
  return `${items.length}개로 나눴어요: ${briefList(items.map((item) => item.title))}${waiting ? `. 이미 있던 ${waiting}개는 그대로예요.` : ''}`;
}

export const withStaple = (staples: Staple[], staple: Staple) => (staples.some(({ id }) => id === staple.id) ? staples : [...staples, staple]);
export const withoutStaple = (staples: Staple[], id: string) => staples.filter((staple) => staple.id !== id);

export function stapleErrorMessage(error: unknown): string {
  const message = errorText(error);
  if (message === 'ALREADY_SAVED') return '이미 자주 사는 것에 있어요.';
  if (message === 'STAPLES_FULL') return `자주 사는 것은 ${stapleLimit}개까지 둘 수 있어요. 안 쓰는 것을 지운 뒤에 다시 시도해 주세요.`;
  return shoppingErrorMessage(error);
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}
/** Null when the server does not keep them yet (before migration 51). */
export async function getStaples(householdId: string): Promise<Staple[] | null> {
  const { data, error } = await requireSupabase().rpc('get_shopping_staples', { p_household_id: householdId });
  if (errorCode(error) === 'PGRST202') return null;
  if (error) throw error;
  return parseStaples(data);
}
export async function addStaple(input: { householdId: string; title: string }, requestId: string): Promise<Staple> {
  const { data, error } = await requireSupabase().rpc('add_shopping_staple', { p_request_id: requestId, p_household_id: input.householdId, p_title: input.title });
  if (error) throw error;
  return { id: text(record(data).id), title: input.title };
}
export async function removeStaple(input: { householdId: string; stapleId: string }, requestId: string): Promise<void> {
  const { error } = await requireSupabase().rpc('remove_shopping_staple', { p_request_id: requestId, p_household_id: input.householdId, p_staple_id: input.stapleId });
  if (error) throw error;
}
/** Writes the names on the shopping list, or none of them when there is no room for all. */
export async function addShoppingItems(input: { householdId: string; titles: string[] }, requestId: string): Promise<AddedItem[]> {
  const { data, error } = await requireSupabase().rpc('add_shopping_items', { p_request_id: requestId, p_household_id: input.householdId, p_titles: input.titles });
  if (error) throw error;
  return parseAdded(data);
}
/**
 * S24-T: a line that holds several names becomes a line for each. The names are written first and the line is taken off
 * after, as the same request: cut off in between nothing is lost, and sent again nothing is written twice. Whoever bought
 * the line or took it off first is not undone (`parted` is false).
 */
export async function splitShoppingItem(
  input: { householdId: string; itemId: string; titles: string[] }, requestId: string,
): Promise<{ parted: boolean; items: AddedItem[] }> {
  const { householdId, itemId, titles } = input;
  const items = await addShoppingItems({ householdId, titles }, requestId);
  try {
    await removeShoppingItem({ householdId, itemId }, requestId);
    return { parted: true, items };
  } catch (error) {
    if (!isStaleError(error)) throw error;
    return { parted: false, items };
  }
}
