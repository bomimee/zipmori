import { randomUUID } from 'expo-crypto';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';
import { commonErrorMessage, errorCode, errorText } from '@/shared/errors';

// S07-C: photos of an item (ITM002_Photo, ITM003_Photos) or a location (LOC002_Photo, LOC003_Photos).
export const photoBucket = 'item-photos';
export const maxPhotos = 5;
export const maxPhotoBytes = 10 * 1024 * 1024;
export const photoTypes = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PhotoType = (typeof photoTypes)[number];
export type PhotoTarget = { kind: 'ITEM' | 'LOCATION'; id: string };
export type Photo = {
  id: string; object_name: string; content_type: PhotoType; created_by: string | null; created_at: string;
  /** A signed link valid for an hour, or null when it could not be made. */
  url: string | null;
};
/** One image chosen with the picker. */
export type PickedPhoto = { uri: string; mimeType?: string | null; fileSize?: number | null; fileName?: string | null; width?: number; height?: number };

const signedUrlSeconds = 60 * 60;
const extensionTypes: Record<string, PhotoType> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

export function createPhotoRequestId() {
  return randomUUID();
}

/** Errors decided on the device, named like the server's. */
const failure = (message: 'PHOTO_TYPE' | 'PHOTO_TOO_LARGE' | 'PHOTO_UNREADABLE') => ({ code: '22023', message });

/** The stored type of a picked image, or null for anything else (HEIC, GIF, video…). */
export function photoTypeOf(photo: PickedPhoto): PhotoType | null {
  const declared = photo.mimeType?.toLowerCase();
  if (declared) return declared === 'image/jpg' ? 'image/jpeg' : (photoTypes as readonly string[]).includes(declared) ? declared as PhotoType : null;
  const extension = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(photo.fileName || photo.uri)?.[1]?.toLowerCase();
  return extension ? extensionTypes[extension] ?? null : null;
}

export function photoErrorMessage(error: unknown): string {
  const common = commonErrorMessage(error);
  if (common) return common;
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'PHOTO_LIMIT') return `사진은 ${maxPhotos}장까지 올릴 수 있어요. 다른 사진을 삭제한 뒤 추가해 주세요.`;
  if (message === 'PHOTO_TOO_LARGE' || /maximum allowed size|too large/i.test(message)) return '사진은 한 장에 10MB까지 올릴 수 있어요.';
  if (message === 'PHOTO_TYPE' || /mime type/i.test(message)) return 'JPG·PNG·WEBP 사진만 올릴 수 있어요.';
  if (message === 'PHOTO_UNREADABLE') return '고른 사진을 읽지 못했어요. 다른 사진을 골라 주세요.';
  if (message === 'PHOTO_NOT_UPLOADED') return '사진을 올리지 못했어요. 다시 시도해 주세요.';
  if (message === 'TARGET_NOT_FOUND') return '물건이나 장소가 삭제돼 사진을 바꿀 수 없어요. 화면을 새로 확인해 주세요.';
  if (code === 'PT404') return '사진을 찾을 수 없어요. 이미 삭제됐을 수 있어요.';
  if (code === '42501') return '이 가족 공간의 사진에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.';
  if (code === '22023') return '사진 요청 값을 다시 확인해 주세요.';
  return '사진 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
}

/** READY photos, oldest first, each with a signed link. Photos stay listed if signing fails. */
export async function listPhotos(householdId: string, target: PhotoTarget): Promise<Photo[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc('list_photos', { p_household_id: householdId, p_target_kind: target.kind, p_target_id: target.id });
  if (error) throw error;
  const rows = (data ?? []) as Omit<Photo, 'url'>[];
  if (!rows.length) return [];
  const signed = await client.storage.from(photoBucket).createSignedUrls(rows.map((row) => row.object_name), signedUrlSeconds);
  const links = new Map((signed.data ?? []).map((entry) => [entry.path, entry.error ? null : entry.signedUrl || null]));
  return rows.map((row) => ({ ...row, url: links.get(row.object_name) ?? null }));
}

/**
 * S22-H: the global fetch is expo/fetch, which opens a file:// address without decoding it. Expo Go keeps picked
 * photos in a folder whose name has %-escapes, so fetch answered 404 with the text "File not found", and that text
 * was stored as the photo. On a device the file module reads the file itself; the web reads its blob: address.
 */
async function readPhoto(uri: string) {
  try {
    if (Platform.OS !== 'web' && /^(file|content):/i.test(uri)) return await new File(uri).arrayBuffer();
    const answer = await fetch(uri);
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    return await answer.arrayBuffer();
  } catch {
    throw failure('PHOTO_UNREADABLE');
  }
}

const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** S22-H: the type the bytes themselves show (JPG·PNG·WEBP), or null for anything else, such as an error page. */
export function sniffPhotoType(body: ArrayBuffer): PhotoType | null {
  const bytes = new Uint8Array(body, 0, Math.min(body.byteLength, 12));
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && pngSignature.every((value, at) => bytes[at] === value)) return 'image/png';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Checked bytes go up with the type they really are; bytes that are no image at all are never uploaded. */
function checkedBody(body: ArrayBuffer): { contentType: PhotoType; body: ArrayBuffer } {
  if (!body.byteLength) throw failure('PHOTO_UNREADABLE');
  if (body.byteLength > maxPhotoBytes) throw failure('PHOTO_TOO_LARGE');
  const contentType = sniffPhotoType(body);
  if (!contentType) throw failure('PHOTO_UNREADABLE');
  return { contentType, body };
}

/** The checks that need no reading (JPG·PNG·WEBP, the declared size within 10MB), for a photo kept until later. */
export function checkPickedPhoto(photo: PickedPhoto): PhotoType {
  const contentType = photoTypeOf(photo);
  if (!contentType) throw failure('PHOTO_TYPE');
  if ((photo.fileSize ?? 0) > maxPhotoBytes) throw failure('PHOTO_TOO_LARGE');
  return contentType;
}

/**
 * The picked image's bytes, refused before any upload when its type, size or contents are wrong (10MB, JPG·PNG·WEBP).
 * The declared type is checked before reading; the type that goes up is the one the bytes show.
 */
export async function readCheckedPhoto(photo: PickedPhoto): Promise<{ contentType: PhotoType; body: ArrayBuffer }> {
  checkPickedPhoto(photo);
  const body = await readPhoto(photo.uri);
  return checkedBody(body);
}

/**
 * S18-J: a picture on the web, such as a social login's profile picture, read and checked like a picked one. Its type
 * comes from the answer (or the address), and anything that is not a readable JPG·PNG·WEBP within 10MB is refused.
 */
export async function readRemotePhoto(url: string): Promise<{ contentType: PhotoType; body: ArrayBuffer }> {
  let answer: Response;
  try {
    answer = await fetch(url);
  } catch {
    throw failure('PHOTO_UNREADABLE');
  }
  if (!answer.ok) throw failure('PHOTO_UNREADABLE');
  const declared = answer.headers.get('content-type')?.split(';')[0]?.trim() || null;
  if (!photoTypeOf({ uri: url, mimeType: declared })) throw failure('PHOTO_TYPE');
  if (Number(answer.headers.get('content-length') ?? 0) > maxPhotoBytes) throw failure('PHOTO_TOO_LARGE');
  let body: ArrayBuffer;
  try {
    body = await answer.arrayBuffer();
  } catch {
    throw failure('PHOTO_UNREADABLE');
  }
  return checkedBody(body);
}

// Best effort: whatever fails here is left to the server clean-up job (docs/ITEM_DB.md).
async function release(householdId: string, photoId: string, objectName: string) {
  const client = requireSupabase();
  try {
    await client.rpc('delete_photo', { p_request_id: createPhotoRequestId(), p_household_id: householdId, p_photo_id: photoId });
  } catch { /* the clean-up job retires abandoned reservations */ }
  try {
    await client.storage.from(photoBucket).remove([objectName]);
  } catch { /* the clean-up job removes released files */ }
}

/**
 * Reserves a slot, uploads the file into it, then confirms it. A failure after the reservation
 * releases it, so a retry starts over with a new reservation instead of holding two slots.
 */
export async function uploadPhoto({ householdId, target, photo }: { householdId: string; target: PhotoTarget; photo: PickedPhoto }) {
  const { contentType, body } = await readCheckedPhoto(photo);
  const client = requireSupabase();
  const begun = await client.rpc('begin_photo_upload', {
    p_request_id: createPhotoRequestId(), p_household_id: householdId, p_target_kind: target.kind, p_target_id: target.id, p_content_type: contentType,
  });
  if (begun.error) throw begun.error;
  const { photo_id: photoId, object_name: objectName } = begun.data as { photo_id: string; object_name: string };
  try {
    const stored = await client.storage.from(photoBucket).upload(objectName, body, { contentType, upsert: false });
    if (stored.error) throw stored.error;
    const completed = await client.rpc('complete_photo_upload', { p_request_id: createPhotoRequestId(), p_household_id: householdId, p_photo_id: photoId });
    if (completed.error) throw completed.error;
    return completed.data as { household_id: string; photo_id: string; object_name: string };
  } catch (error) {
    await release(householdId, photoId, objectName);
    throw error;
  }
}

/** Deletes the photo, then its file; a file left behind is removed by the clean-up job. */
export async function deletePhoto(input: { householdId: string; photoId: string }, requestId: string) {
  const client = requireSupabase();
  const { data, error } = await client.rpc('delete_photo', { p_request_id: requestId, p_household_id: input.householdId, p_photo_id: input.photoId });
  if (error) throw error;
  const receipt = data as { household_id: string; photo_id: string; object_name: string; deleted: true };
  try {
    await client.storage.from(photoBucket).remove([receipt.object_name]);
  } catch { /* left to the clean-up job */ }
  return receipt;
}
