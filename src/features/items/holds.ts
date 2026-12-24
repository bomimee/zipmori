import { memberLabel } from '@/features/household/members';
import { supabase } from '@/lib/supabase';
import { formatDay, householdToday } from '@/shared/dates';
import { errorCode, errorText } from '@/shared/errors';
import { itemErrorMessage } from './items';

/**
 * S23-I: a thing someone took from its place and is using. One member has a thing at a time, and the mark goes
 * when the thing is put back, deleted, or its holder leaves the household.
 */
export type ItemHold = { item_id: string; item_name: string; holder_id: string; held_at: string };
/** How many things of a household may be marked at a time. */
export const itemHoldLimit = 100;
/** How many of them the items tab lists before asking to see all. */
export const shownHoldCount = 3;

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const moment = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : '');

/**
 * The server's marks as the app uses them. A row the screens could not show or act on is left out: one without its
 * item, its holder or the moment it was taken.
 */
export function parseItemHolds(value: unknown): ItemHold[] {
  return (Array.isArray(value) ? value : []).flatMap((entry): ItemHold[] => {
    const row = (entry ?? {}) as Record<string, unknown>;
    return text(row.item_id) && text(row.holder_id) && moment(row.held_at)
      ? [{ item_id: text(row.item_id), item_name: text(row.item_name), holder_id: text(row.holder_id), held_at: moment(row.held_at) }]
      : [];
  });
}

/** Who has it, as a list row or a chip says it: "내가 쓰는 중", "하준 쓰는 중". */
export const holderWords = (holderId: string, me: string | undefined, names?: ReadonlyMap<string, string>) =>
  (holderId === me ? '내가 쓰는 중' : `${memberLabel(holderId, me, names)} 쓰는 중`);
/**
 * Since which household day: "오늘부터", "어제부터", "12월 20일 (일)부터". A moment the device's clock has not
 * reached yet reads as today.
 */
export function sinceWords(heldAt: string, today: string) {
  const day = householdToday(new Date(heldAt));
  return `${formatDay(day > today ? today : day, today)}부터`;
}
/** Who has it and since when, e.g. "하준 쓰는 중 · 어제부터". */
export const holdLine = (hold: Pick<ItemHold, 'holder_id' | 'held_at'>, me: string | undefined, today: string, names?: ReadonlyMap<string, string>) =>
  `${holderWords(hold.holder_id, me, names)} · ${sinceWords(hold.held_at, today)}`;

export function holdErrorMessage(error: unknown): string {
  const message = errorText(error);
  if (message === 'HOLDER_CHANGED') return '그사이 쓰는 사람이 바뀌었어요. 지금 상태를 확인한 뒤 다시 눌러 주세요.';
  if (message === 'HOLDS_FULL') return `쓰는 중 표시는 한 가족에 ${itemHoldLimit}개까지 둘 수 있어요. 제자리에 둔 물건의 표시를 먼저 지워 주세요.`;
  return itemErrorMessage(error);
}
/** Someone else was first: who has the thing is not what the screen shows, so read it again. */
export const isChangedHolderError = (error: unknown) => errorText(error) === 'HOLDER_CHANGED';
/** The thing itself is gone: deleted, or no longer the household's. */
export const isMissingItemError = (error: unknown) => errorCode(error) === 'PT404';

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** The things of the household that someone has, the latest first; with `itemId`, that thing's mark only. */
export async function listItemHolds(householdId: string, itemId: string | null = null): Promise<ItemHold[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_item_holds', { p_household_id: householdId, p_item_id: itemId });
  if (error) throw error;
  return parseItemHolds(data);
}

/**
 * Says: I have it now. `expectedHolderId` is who the screen showed having it (null: nobody). Answers the moment the
 * server kept ('' when it did not say).
 */
export async function holdItem(
  input: { householdId: string; itemId: string; expectedHolderId: string | null }, requestId: string,
): Promise<{ heldAt: string }> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('hold_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId, p_expected_holder_id: input.expectedHolderId,
  });
  if (error) throw error;
  return { heldAt: moment(((data ?? {}) as Record<string, unknown>).held_at) };
}

/** Says: it is back in its place, for the holder the screen showed. */
export async function releaseItem(input: { householdId: string; itemId: string; expectedHolderId: string }, requestId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('release_item', {
    p_request_id: requestId, p_household_id: input.householdId, p_item_id: input.itemId, p_expected_holder_id: input.expectedHolderId,
  });
  if (error) throw error;
}
