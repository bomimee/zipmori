import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';
import { stickerCatalog, type StickerId } from './stickerCatalog';

// S21-D: the household's room, decorated with its unlocked stickers. Positions are percents of the room, 0–100.
export type RoomSticker = {
  sticker_id: StickerId; x: number; y: number; flipped: boolean; placed_by: string | null; placed_at: string;
  updated_by: string | null; updated_at: string; version: number;
};
export type RoomReceipt = { household_id: string; sticker_id: StickerId; x: number; y: number; flipped: boolean; version: number };

/** Where a newly placed sticker lands: the middle of the floor. */
export const dropSpot = { x: 50, y: 70 } as const;
/** How far one tap of a move button goes, in percent. */
export const moveStep = 10;

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export const createRoomRequestId = () => randomUUID();
const known = (id: unknown): id is StickerId => stickerCatalog.some((sticker) => sticker.id === id);
export const stickerName = (id: StickerId) => stickerCatalog.find((sticker) => sticker.id === id)?.name ?? id;

/** Keeps a position on the room. */
export const clampPercent = (value: number) => Math.min(100, Math.max(0, Math.round(value)));

/** "왼쪽 위", "가운데", "오른쪽 아래": where a sticker is, in words, by thirds of the room. */
export function describePosition(x: number, y: number) {
  const column = x < 34 ? '왼쪽' : x > 66 ? '오른쪽' : '';
  const row = y < 34 ? '위' : y > 66 ? '아래' : '';
  if (!column && !row) return '가운데';
  if (!row) return `${column} 가운데`;
  if (!column) return `가운데 ${row}`;
  return `${column} ${row}`;
}

export function roomErrorMessage(error: unknown) {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'STICKER_CHANGED') return '다른 가족이 먼저 옮겼어요. 방을 다시 불러왔어요.';
  if (message === 'ALREADY_PLACED') return '이미 방에 있는 스티커예요. 방을 다시 불러왔어요.';
  if (message === 'STICKER_LOCKED') return '아직 열리지 않은 스티커예요. 하트를 더 모아 주세요.';
  if (code === 'PT404') return '이미 스티커북에 들어간 스티커예요. 방을 다시 불러왔어요.';
  if (code === '42501') return '이 가족 공간의 방을 꾸밀 수 없어요. 가족 공간을 다시 선택해 주세요.';
  if (code === '22023') return '자리를 다시 골라 주세요.';
  return '방을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.';
}

export function roomLoadErrorMessage(error: unknown) {
  const common = commonErrorMessage(error);
  if (common) return common;
  if (errorCode(error) === '42501') return '이 가족 공간의 방을 볼 수 없어요. 가족 공간을 다시 선택해 주세요.';
  return '방을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
}

/** The placed stickers this app can draw, earliest placed first (later ones are drawn on top). */
export async function listRoomStickers(householdId: string): Promise<RoomSticker[]> {
  const { data, error } = await requireSupabase().rpc('list_room_stickers', { p_household_id: householdId });
  if (error) throw error;
  return ((data ?? []) as (Omit<RoomSticker, 'sticker_id'> & { sticker_id: unknown })[])
    .filter((row): row is RoomSticker => known(row.sticker_id));
}

export async function placeSticker(input: { householdId: string; stickerId: StickerId; x: number; y: number }, requestId: string) {
  const { data, error } = await requireSupabase().rpc('place_sticker', {
    p_request_id: requestId, p_household_id: input.householdId, p_sticker_id: input.stickerId, p_x: input.x, p_y: input.y,
  });
  if (error) throw error;
  return data as RoomReceipt;
}

export async function moveSticker(input: {
  householdId: string; stickerId: StickerId; expectedVersion: number; x: number; y: number; flipped: boolean;
}, requestId: string) {
  const { data, error } = await requireSupabase().rpc('move_sticker', {
    p_request_id: requestId, p_household_id: input.householdId, p_sticker_id: input.stickerId, p_expected_version: input.expectedVersion,
    p_x: input.x, p_y: input.y, p_flipped: input.flipped,
  });
  if (error) throw error;
  return data as RoomReceipt;
}

export async function removeSticker(input: { householdId: string; stickerId: StickerId; expectedVersion: number }, requestId: string) {
  const { data, error } = await requireSupabase().rpc('remove_sticker', {
    p_request_id: requestId, p_household_id: input.householdId, p_sticker_id: input.stickerId, p_expected_version: input.expectedVersion,
  });
  if (error) throw error;
  return data as { household_id: string; sticker_id: StickerId; removed: true };
}
