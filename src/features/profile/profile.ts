import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { readCheckedPhoto, photoErrorMessage, type PickedPhoto } from '@/features/photos/photos';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';

// S18: SET-001 (own profile, shared with the people in your households) and leaving a household.
export const profilePhotoBucket = 'profile-photos';
export const maxNicknameLength = 30;
export type Profile = { display_name: string | null; avatar_path: string | null; created_at: string; updated_at: string };
export type MemberProfile = { user_id: string; display_name: string | null; avatar_path: string | null };

const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
const signedUrlSeconds = 60 * 60;

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** SET003_TermsUrl·PrivacyUrl: https pages set at build time; null until the documents exist (temporary assumption). */
export function policyLinks(env: Record<string, string | undefined> = {
  terms: process.env.EXPO_PUBLIC_TERMS_URL, privacy: process.env.EXPO_PUBLIC_PRIVACY_URL,
}) {
  const https = (value: string | undefined) => (value && /^https:\/\/[^\s]+$/.test(value.trim()) ? value.trim() : null);
  return { terms: https(env.terms), privacy: https(env.privacy) };
}

/** SET001_Nickname: 1~30 characters after trimming, no line breaks or tabs. */
export function validateNickname(value: string) {
  const name = value.trim();
  if (!name) return '닉네임을 입력해 주세요.';
  if ([...name].length > maxNicknameLength) return `닉네임은 ${maxNicknameLength}자 이하로 입력해 주세요.`;
  if (/[\u0000-\u001f\u007f]/.test(name)) return '닉네임에는 줄바꿈이나 탭을 넣을 수 없어요.';
  return undefined;
}

export function profileErrorMessage(error: unknown) {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'CAMERA_DENIED') return '카메라 권한이 없어요. 기기 설정에서 집모리의 카메라 접근을 허용해 주세요.';
  if (message === 'TRANSFER_ADMIN_FIRST') return '다른 구성원이 있으면 관리자를 먼저 넘겨야 나갈 수 있어요.';
  if (message === 'NOT_MEMBER') return '이미 이 가족 공간의 구성원이 아니에요. 가족 정보를 새로 확인해 주세요.';
  if (/^PHOTO_/.test(message) || /mime type|maximum allowed size|too large/i.test(message)) return photoErrorMessage(error);
  if (code === '42501') return '로그인이 필요해요. 다시 로그인해 주세요.';
  if (code === '22023') return '입력한 값을 다시 확인해 주세요.';
  if (code === 'PT409') return '다른 요청과 겹쳤어요. 화면을 새로 확인해 주세요.';
  return '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

export async function getMyProfile(): Promise<Profile | null> {
  const { data, error } = await requireSupabase().rpc('get_my_profile');
  if (error) throw error;
  return ((data ?? []) as Profile[])[0] ?? null;
}

/** SET001_BTN_Save */
export async function updateMyProfile(displayName: string): Promise<Profile> {
  const { data, error } = await requireSupabase().rpc('update_my_profile', { p_display_name: displayName.trim() });
  if (error) throw error;
  return ((data ?? []) as Profile[])[0];
}

/** Active members' names and photos for the household in use (`list_member_profiles`). */
export async function listMemberProfiles(householdId: string): Promise<MemberProfile[]> {
  const { data, error } = await requireSupabase().rpc('list_member_profiles', { p_household_id: householdId });
  if (error) throw error;
  return (data ?? []) as MemberProfile[];
}

/** A signed link for a profile photo, or null when there is none or it could not be made. */
export async function profilePhotoUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  try {
    const { data, error } = await requireSupabase().storage.from(profilePhotoBucket).createSignedUrl(path, signedUrlSeconds);
    return error ? null : data.signedUrl;
  } catch {
    return null;
  }
}

// The previous file goes once the new one is current; a file left behind only its owner can see.
async function removeFile(path: string | null) {
  if (!path) return;
  try {
    await requireSupabase().storage.from(profilePhotoBucket).remove([path]);
  } catch { /* owner-only and never shared once replaced */ }
}

/** SET001_BTN_EditPhoto: uploads into the caller's folder, then makes it the profile photo. */
export async function changeProfilePhoto(userId: string, photo: PickedPhoto) {
  const { contentType, body } = await readCheckedPhoto(photo);
  const client = requireSupabase();
  const path = `${userId}/${randomUUID()}.${extensions[contentType]}`;
  const stored = await client.storage.from(profilePhotoBucket).upload(path, body, { contentType, upsert: false });
  if (stored.error) throw stored.error;
  const { data, error } = await client.rpc('set_profile_photo', { p_object_name: path });
  if (error) {
    // Only a refusal the server answered proves the file is unused; after a lost reply it may already be current.
    if (errorCode(error)) await removeFile(path);
    throw error;
  }
  await removeFile(data as string | null);
  return path;
}

export async function removeProfilePhoto() {
  const { data, error } = await requireSupabase().rpc('set_profile_photo', { p_object_name: null });
  if (error) throw error;
  await removeFile(data as string | null);
}

/** Leaving a household (D-08): a retry with the same request gets the first receipt. */
export async function leaveHousehold(householdId: string, requestId: string) {
  const { data, error } = await requireSupabase().rpc('leave_household', { p_request_id: requestId, p_household_id: householdId });
  if (error) throw error;
  return data as { household_id: string; left: true; closed: boolean };
}
