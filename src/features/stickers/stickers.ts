import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode } from '@/shared/errors';
import { stickerCatalog, type StickerId, type StickerKind } from './stickerCatalog';

// S21-C: the household's hearts and the stickers they unlock (`get_sticker_book`). Hearts belong to the household;
// the server gives totals only.
export type Sticker = {
  id: StickerId; name: string; kind: StickerKind; hearts_needed: number; unlocked: boolean; unlocked_at: string | null;
};
export type StickerBook = { hearts: number; today: number; daily_limit: number; stickers: Sticker[] };

/** How long a sticker reads as new after it unlocks. */
export const newStickerDays = 7;

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);

/**
 * The server's book joined with the app's catalog, in the server's order (hearts needed). A sticker this version of the
 * app cannot draw is left out; so is one the server does not know yet.
 */
export function parseStickerBook(value: unknown): StickerBook {
  const record = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const rows = Array.isArray(record.stickers) ? record.stickers as Record<string, unknown>[] : [];
  const stickers = rows.flatMap((row): Sticker[] => {
    const known = stickerCatalog.find((sticker) => sticker.id === row?.id);
    if (!known) return [];
    return [{
      id: known.id, name: known.name, kind: known.kind, hearts_needed: count(row.hearts_needed), unlocked: row.unlocked === true,
      unlocked_at: typeof row.unlocked_at === 'string' ? row.unlocked_at : null,
    }];
  });
  return { hearts: count(record.hearts), today: count(record.today), daily_limit: count(record.daily_limit), stickers };
}

/** The first sticker still locked and the hearts left to reach it, or null when every sticker is unlocked. */
export function nextSticker(book: StickerBook) {
  const sticker = book.stickers.find((entry) => !entry.unlocked);
  return sticker ? { sticker, remaining: Math.max(1, sticker.hearts_needed - book.hearts) } : null;
}

/**
 * How far the hearts are from the previous sticker to the next one, 0–100. Hearts given back below the previous one
 * read as 0; with every sticker unlocked, 100.
 */
export function progressToNext(book: StickerBook) {
  const next = nextSticker(book);
  if (!next) return 100;
  const from = Math.max(0, ...book.stickers.filter((entry) => entry.hearts_needed < next.sticker.hearts_needed).map((entry) => entry.hearts_needed));
  const span = next.sticker.hearts_needed - from;
  if (span <= 0) return 0;
  return Math.round(Math.min(1, Math.max(0, (book.hearts - from) / span)) * 100);
}

/** Unlocked within the last week, by its recorded time. Stickers there from the start have none. */
export function isNewSticker(sticker: Sticker, now = Date.now()) {
  if (!sticker.unlocked || !sticker.unlocked_at) return false;
  const at = Date.parse(sticker.unlocked_at);
  return Number.isFinite(at) && now - at < newStickerDays * 24 * 60 * 60 * 1000;
}

/** "하트 40개에 열려요" for a locked one; "열림" or "새로 열림" for an unlocked one. */
export function stickerStatus(sticker: Sticker, now = Date.now()) {
  if (!sticker.unlocked) return `하트 ${sticker.hearts_needed}개에 열려요`;
  return isNewSticker(sticker, now) ? '새로 열림' : '열림';
}

export function stickerErrorMessage(error: unknown) {
  const common = commonErrorMessage(error);
  if (common) return common;
  if (errorCode(error) === '42501') return '이 가족 공간의 스티커북을 볼 수 없어요. 가족 공간을 다시 선택해 주세요.';
  return '스티커북을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
}

export async function getStickerBook(householdId: string): Promise<StickerBook> {
  const { data, error } = await requireSupabase().rpc('get_sticker_book', { p_household_id: householdId });
  if (error) throw error;
  return parseStickerBook(data);
}
