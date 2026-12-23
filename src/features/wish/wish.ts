import { randomUUID } from 'expo-crypto';
import { memberLabel } from '@/features/household/members';
import { supabase } from '@/lib/supabase';
import { formatDay, householdToday } from '@/shared/dates';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';

/** S23-E: the household's open wish with the hearts gathered for it since it was made. */
export type FamilyWish = {
  id: string; title: string; hearts_needed: number; hearts: number;
  /** Who wrote it down; null when they are no longer in the household. */
  created_by: string | null; created_at: string; version: number;
};
/** A wish the household said came true. */
export type GrantedWish = { id: string; title: string; hearts_needed: number; created_at: string; granted_at: string };
/** `daily_limit` is the most hearts a day can bring; `granted` is the latest first, twenty at most. */
export type WishBoard = { daily_limit: number; wish: FamilyWish | null; granted: GrantedWish[] };
/** What a command answers with: the wish as it is stored. */
export type WishReceipt = { household_id: string; id: string; title: string; hearts_needed: number; version: number; granted_at: string | null };

export const wishTitleLimit = 40;
/** The hearts a wish is offered at. The household earns ten a day at most, so 30 is three days at the least. */
export const wishHeartChoices = [30, 50, 100, 200, 300] as const;
export const defaultWishHearts = 100;
/** How many wishes that came true the server lists. */
export const grantedWishLimit = 20;
/** One per command: a retry of the same command keeps it (`requestFor`), so the server answers it once. */
export const createWishRequestId = () => randomUUID();

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const moment = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : '');
const record = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;

/** The server's board as the app uses it. A wish without an id, a title or the moment it is counted from is left out. */
export function parseWishBoard(value: unknown): WishBoard {
  const board = record(value);
  const open = record(board.wish);
  const wish: FamilyWish | null = text(open.id) && text(open.title) && moment(open.created_at) ? {
    id: text(open.id), title: text(open.title), hearts_needed: count(open.hearts_needed), hearts: count(open.hearts),
    created_by: text(open.created_by) || null, created_at: moment(open.created_at), version: count(open.version),
  } : null;
  const granted = (Array.isArray(board.granted) ? board.granted : []).flatMap((entry): GrantedWish[] => {
    const row = record(entry);
    return text(row.id) && text(row.title) && moment(row.granted_at) ? [{
      id: text(row.id), title: text(row.title), hearts_needed: count(row.hearts_needed), created_at: moment(row.created_at), granted_at: moment(row.granted_at),
    }] : [];
  });
  return { daily_limit: count(board.daily_limit), wish, granted };
}

type Gathered = Pick<FamilyWish, 'hearts' | 'hearts_needed'>;
/** The hearts gathered, never more than the wish takes: what is shown as "37/100". */
export const wishHearts = (wish: Gathered) => Math.min(wish.hearts, wish.hearts_needed);
/** The hearts still to gather; 0 once the wish is ready. */
export const wishRemaining = (wish: Gathered) => Math.max(0, wish.hearts_needed - wish.hearts);
/** Gathered: the household can say it came true. */
export const wishReady = (wish: Gathered) => wish.hearts_needed > 0 && wish.hearts >= wish.hearts_needed;
/** How far along, 0–100, for the bar. */
export const wishProgress = (wish: Gathered) => (wish.hearts_needed > 0 ? Math.round((wishHearts(wish) / wish.hearts_needed) * 100) : 0);
/** The fewest days `hearts` hearts take when a day brings `dailyLimit` at most; null when the limit is not known. */
export const wishDaysAtLeast = (hearts: number, dailyLimit: number) => (dailyLimit > 0 ? Math.ceil(hearts / dailyLimit) : null);

/** The second line of the home row, e.g. "하트 37/100 · 63개 남았어요". */
export const wishRowDetail = (wish: Gathered) => `하트 ${wishHearts(wish)}/${wish.hearts_needed} · ${
  wishReady(wish) ? '다 모았어요! 소원을 이뤄 보세요' : `${wishRemaining(wish)}개 남았어요`}`;
/** Who wrote the wish down, or '' when they are no longer in the household. */
export const wishWriter = (wish: Pick<FamilyWish, 'created_by'>, me: string | undefined, names?: ReadonlyMap<string, string>) =>
  (!wish.created_by ? '' : wish.created_by === me ? '내가 적은 소원이에요.' : `${memberLabel(wish.created_by, me, names)}님이 적은 소원이에요.`);
/** The household day the hearts are counted from, e.g. "12월 20일 (일)부터 모은 하트를 세요." */
export const wishSince = (wish: Pick<FamilyWish, 'created_at'>, today: string) =>
  `${formatDay(householdToday(new Date(wish.created_at)), today)}부터 모은 하트를 세요.`;
/** A wish that came true: what it took and the household day it came true, e.g. "하트 100개 · 어제 이룸". */
export const grantedDetail = (wish: Pick<GrantedWish, 'hearts_needed' | 'granted_at'>, today: string) =>
  `하트 ${wish.hearts_needed}개 · ${formatDay(householdToday(new Date(wish.granted_at)), today)} 이룸`;

/** The hearts to choose from, with the wish's own number when it is not one of them (another app version may offer others). */
export function wishHeartOptions(current?: number): { value: string; label: string }[] {
  const values: number[] = [...wishHeartChoices];
  if (current !== undefined && !values.includes(current)) values.push(current);
  return values.sort((a, b) => a - b).map((hearts) => ({ value: String(hearts), label: `${hearts}개` }));
}

/** A title as it is kept (one line without the blanks around it), or what is wrong with it. */
export function checkWishTitle(value: string): { title: string; error?: undefined } | { title?: undefined; error: string } {
  const title = value.trim();
  if (!title) return { error: '소원을 적어 주세요.' };
  const letters = [...title];
  // Line breaks, tabs and other control characters: the server keeps a wish to one line.
  if (letters.some((letter) => { const code = letter.codePointAt(0) ?? 0; return code < 0x20 || (code >= 0x7f && code <= 0x9f); })) {
    return { error: '소원은 한 줄로 적어 주세요.' };
  }
  if (letters.length > wishTitleLimit) return { error: `소원은 ${wishTitleLimit}자까지 적을 수 있어요.` };
  return { title };
}

export function wishErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'WISH_EXISTS') return '가족이 이미 소원을 정했어요. 지금 소원을 확인해 주세요.';
  if (message === 'WISH_CHANGED') return '다른 가족이 소원을 먼저 고쳤어요. 지금 소원을 확인해 주세요.';
  if (message === 'NOT_REACHED') return '하트가 아직 모자라요. 하트를 다 모으면 소원을 이룰 수 있어요.';
  if (code === 'PT404') return '소원을 찾을 수 없어요. 이미 이뤘거나 지워졌어요.';
  if (code === '22023') return '소원 이름과 하트 수를 확인해 주세요.';
  if (code === '42501') return '이 가족 공간의 소원을 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  return '소원을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
/** The wish on screen is no longer the household's: read it again. */
export const isStaleWishError = (error: unknown) =>
  ['WISH_EXISTS', 'WISH_CHANGED', 'NOT_REACHED'].includes(errorText(error)) || errorCode(error) === 'PT404';

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export async function getFamilyWish(householdId: string): Promise<WishBoard> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('get_family_wish', { p_household_id: householdId });
  if (error) throw error;
  return parseWishBoard(data);
}

export async function makeFamilyWish(input: { householdId: string; title: string; heartsNeeded: number }, requestId: string): Promise<WishReceipt> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('make_family_wish', {
    p_request_id: requestId, p_household_id: input.householdId, p_title: input.title, p_hearts_needed: input.heartsNeeded,
  });
  if (error) throw error;
  return data as WishReceipt;
}

export async function changeFamilyWish(
  input: { householdId: string; wishId: string; expectedVersion: number; title: string; heartsNeeded: number }, requestId: string,
): Promise<WishReceipt> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('change_family_wish', {
    p_request_id: requestId, p_household_id: input.householdId, p_wish_id: input.wishId, p_expected_version: input.expectedVersion,
    p_title: input.title, p_hearts_needed: input.heartsNeeded,
  });
  if (error) throw error;
  return data as WishReceipt;
}

export async function removeFamilyWish(input: { householdId: string; wishId: string; expectedVersion: number }, requestId: string): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc('remove_family_wish', {
    p_request_id: requestId, p_household_id: input.householdId, p_wish_id: input.wishId, p_expected_version: input.expectedVersion,
  });
  if (error) throw error;
}

export async function grantFamilyWish(input: { householdId: string; wishId: string; expectedVersion: number }, requestId: string): Promise<WishReceipt> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('grant_family_wish', {
    p_request_id: requestId, p_household_id: input.householdId, p_wish_id: input.wishId, p_expected_version: input.expectedVersion,
  });
  if (error) throw error;
  return data as WishReceipt;
}
