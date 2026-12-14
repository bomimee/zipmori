import { supabase } from '@/lib/supabase';
import { photoErrorMessage, type PickedPhoto } from '@/features/photos/photos';
import { clearSinglePhoto, replaceSinglePhoto, signedPhotoUrl } from '@/features/photos/singlePhoto';
import { errorCode, errorText } from '@/shared/errors';
import { householdErrorMessage } from './household';

// S19-E: COM002_GroupImage, the household's cover photo (optional, 10MB). Active members read it; its admin changes it.
export const householdPhotoBucket = 'household-photos';

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

/** A signed link for a household photo, or null when there is none or it could not be made. */
export const householdPhotoUrl = (path: string | null) => signedPhotoUrl(householdPhotoBucket, path);

/** Uploads into the household's folder (admin only), then makes it the household photo. */
export function changeHouseholdPhoto(householdId: string, photo: PickedPhoto) {
  return replaceSinglePhoto(householdPhotoBucket, householdId, photo,
    (path) => requireSupabase().rpc('set_household_photo', { p_household_id: householdId, p_object_name: path }));
}

export function removeHouseholdPhoto(householdId: string) {
  return clearSinglePhoto(householdPhotoBucket,
    () => requireSupabase().rpc('set_household_photo', { p_household_id: householdId, p_object_name: null }));
}

export function householdPhotoErrorMessage(error: unknown): string {
  const message = errorText(error);
  if (message === 'CAMERA_DENIED') return '카메라 권한이 없어요. 기기 설정에서 집모리의 카메라 접근을 허용해 주세요.';
  if (/^PHOTO_/.test(message) || /mime type|maximum allowed size|too large/i.test(message)) return photoErrorMessage(error);
  if (errorCode(error) === '42501') return '가족 공간 사진은 관리자만 바꿀 수 있어요. 가족 정보를 새로 확인해 주세요.';
  if (errorCode(error) === '22023') return photoErrorMessage(error);
  return householdErrorMessage(error);
}
