import { supabase } from '@/lib/supabase';
import { photoErrorMessage, readRemotePhoto, type PickedPhoto } from '@/features/photos/photos';
import { clearSinglePhoto, replaceSinglePhoto, signedPhotoUrl, storeSinglePhoto } from '@/features/photos/singlePhoto';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';

// S18: SET-001 (own profile, shared with the people in your households) and leaving a household.
export const profilePhotoBucket = 'profile-photos';
export const maxNicknameLength = 30;
export type Profile = { display_name: string | null; avatar_path: string | null; created_at: string; updated_at: string };
/** `avatar_path`: the photo the member shows; null when they show their avatar (S18-J) or have no photo. */
export type MemberProfile = { user_id: string; display_name: string | null; avatar_path: string | null };
/** S18-J: what the people in your households see next to your name. */
export type Face = 'avatar' | 'photo';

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
  if (message === 'PHOTO_REQUIRED') return '먼저 프로필 사진을 정해 주세요.';
  if (message === 'SOCIAL_PHOTO_UNREADABLE') return '프로필 사진을 가져오지 못했어요. 잠시 후 다시 시도하거나 앨범에서 골라 주세요.';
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
export const profilePhotoUrl = (path: string | null) => signedPhotoUrl(profilePhotoBucket, path);

/** SET001_BTN_EditPhoto: uploads into the caller's folder, then makes it the profile photo. */
export function changeProfilePhoto(userId: string, photo: PickedPhoto) {
  return replaceSinglePhoto(profilePhotoBucket, userId, photo, (path) => requireSupabase().rpc('set_profile_photo', { p_object_name: path }));
}

export function removeProfilePhoto() {
  return clearSinglePhoto(profilePhotoBucket, () => requireSupabase().rpc('set_profile_photo', { p_object_name: null }));
}

/**
 * S18-J: copies a social login's profile picture into your profile photo, where the household rules apply (private,
 * household only, gone with the account). Like any new photo, it becomes what your households see.
 */
export async function importSocialPhoto(userId: string, url: string) {
  let read: Awaited<ReturnType<typeof readRemotePhoto>>;
  try {
    read = await readRemotePhoto(url);
  } catch (error) {
    if (errorText(error) === 'PHOTO_UNREADABLE') throw { code: '22023', message: 'SOCIAL_PHOTO_UNREADABLE' };
    throw error;
  }
  return storeSinglePhoto(profilePhotoBucket, userId, read, (path) => requireSupabase().rpc('set_profile_photo', { p_object_name: path }));
}

/** S18-J: your own choice, from your own row; null when the server does not have it yet (before migration 29). */
export async function getMyFace(userId: string): Promise<Face | null> {
  const { data, error } = await requireSupabase().from('profiles').select('face').eq('user_id', userId).maybeSingle();
  if (error) {
    if (errorCode(error) === '42703') return null;
    throw error;
  }
  const value = (data as { face?: unknown } | null)?.face;
  return value === 'avatar' || value === 'photo' ? value : null;
}

/** S18-J: shows your avatar or your photo; the photo needs one (PHOTO_REQUIRED). */
export async function setMyFace(face: Face): Promise<Face> {
  const { data, error } = await requireSupabase().rpc('set_my_face', { p_face: face });
  if (error) throw error;
  return data as Face;
}

/** Leaving a household (D-08): a retry with the same request gets the first receipt. */
export async function leaveHousehold(householdId: string, requestId: string) {
  const { data, error } = await requireSupabase().rpc('leave_household', { p_request_id: requestId, p_household_id: householdId });
  if (error) throw error;
  return data as { household_id: string; left: true; closed: boolean };
}
