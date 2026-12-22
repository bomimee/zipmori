import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode } from '@/shared/errors';
import { irisColors } from './avatarArt';
import { avatarPartNames, avatarParts, type AvatarPart, type AvatarStyle } from './avatarOptions';

// S21-B: character avatars. One per person for every household, like the nickname; null until chosen.
export type MemberAvatar = { user_id: string; avatar_style: AvatarStyle | null };

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

const optionOf = <P extends AvatarPart>(part: P, value: unknown) =>
  (avatarParts[part] as readonly { value: string; label: string; color?: string; tint?: string }[]).find((option) => option.value === value);

/** The stored value as a style, or null when it is missing or not exactly the five known parts. */
export function parseAvatarStyle(value: unknown): AvatarStyle | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== avatarPartNames.length) return null;
  return avatarPartNames.every((part) => optionOf(part, record[part])) ? (record as AvatarStyle) : null;
}

// FNV-1a over the user ID: the same person always gets the same default, and family members tend to differ.
function hash(text: string) {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return value;
}

/** The avatar drawn for someone who has not chosen one yet. No accessory, so a chosen one stands out. */
export function defaultAvatarStyle(userId: string): AvatarStyle {
  const seed = hash(userId);
  const pick = <P extends AvatarPart>(part: P, shift: number) =>
    avatarParts[part][(seed >>> shift) % avatarParts[part].length].value as AvatarStyle[P];
  return { hair: pick('hair', 0), hair_color: pick('hair_color', 5), skin: pick('skin', 10), outfit: pick('outfit', 15), accessory: 'none' };
}

/** Colors for drawing: hair, skin, outfit and eyes, and a light tint of the outfit for the background. */
export function avatarColors(style: AvatarStyle) {
  const outfit = optionOf('outfit', style.outfit);
  return {
    hair: optionOf('hair_color', style.hair_color)?.color ?? '#4A2E24',
    skin: optionOf('skin', style.skin)?.color ?? '#F6D7BF',
    outfit: outfit?.color ?? '#C8643B',
    tint: outfit?.tint ?? '#F3E6D3',
    iris: irisColors[style.hair_color] ?? irisColors.brown,
  };
}

/** A short spoken description, e.g. "올림머리, 밤색 머리, 세이지 옷, 리본". */
export function describeAvatar(style: AvatarStyle) {
  const label = (part: AvatarPart) => optionOf(part, style[part])?.label ?? '';
  return [label('hair'), `${label('hair_color')} 머리`, `${label('outfit')} 옷`, style.accessory === 'none' ? '' : label('accessory')]
    .filter(Boolean).join(', ');
}

export function avatarErrorMessage(error: unknown) {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  if (code === '42501') return '로그인이 필요해요. 다시 로그인해 주세요.';
  if (code === '22023') return '고른 모양을 다시 확인해 주세요.';
  // Reading your own row before migration 25 reaches the server: the column is missing (the RPCs give PGRST202 above).
  if (code === '42703') return '서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.';
  return '아바타를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

/** Active members' avatars for the household in use (`list_member_avatars`). */
export async function listMemberAvatars(householdId: string): Promise<MemberAvatar[]> {
  const { data, error } = await requireSupabase().rpc('list_member_avatars', { p_household_id: householdId });
  if (error) throw error;
  return ((data ?? []) as { user_id: string; avatar_style: unknown }[])
    .map((row) => ({ user_id: row.user_id, avatar_style: parseAvatarStyle(row.avatar_style) }));
}

/** Your own avatar, read from your own profile row (no household needed). */
export async function getMyAvatar(userId: string): Promise<AvatarStyle | null> {
  const { data, error } = await requireSupabase().from('profiles').select('avatar_style').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return parseAvatarStyle((data as { avatar_style?: unknown } | null)?.avatar_style);
}

/** Saves your avatar; null puts the default back. */
export async function setMyAvatar(style: AvatarStyle | null): Promise<AvatarStyle | null> {
  const { data, error } = await requireSupabase().rpc('set_my_avatar', { p_style: style });
  if (error) throw error;
  return parseAvatarStyle(data);
}

/**
 * S21-F: the faces shown next to a task's or schedule's assignees, me first as in the names beside them, without
 * repeats and at most `max`; `extra` is how many more there are.
 */
export function facesFor(ids: readonly (string | null)[], me: string | undefined, max = 3) {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const ordered = me && unique.includes(me) ? [me, ...unique.filter((id) => id !== me)] : unique;
  const limit = Math.max(1, max);
  return { shown: ordered.slice(0, limit), extra: Math.max(0, ordered.length - limit) };
}
