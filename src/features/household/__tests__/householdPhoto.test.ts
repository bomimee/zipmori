import { randomUUID } from 'expo-crypto';
import { fileReads, imageBytes } from '@/features/photos/__tests__/imageBytes';
import { supabase } from '@/lib/supabase';
import { changeHouseholdPhoto, householdPhotoErrorMessage, householdPhotoUrl, removeHouseholdPhoto } from '../householdPhoto';

const bucket = { upload: jest.fn(), remove: jest.fn(), createSignedUrl: jest.fn() };
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn(), storage: { from: jest.fn() } } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));

const home = '33333333-3333-4333-8333-333333333333';
const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown) => ({ data, error: null }) as never;
const refusal = (code: string, message: string) => ({ data: null, error: { code, message } }) as never;
const photo = { uri: 'file:///cover.jpg', mimeType: 'image/jpeg', fileSize: 4096 };

beforeEach(() => {
  for (const mock of [rpc(), bucket.upload, bucket.remove, bucket.createSignedUrl]) mock.mockReset();
  jest.mocked(supabase!.storage.from).mockReturnValue(bucket as never);
  jest.mocked(randomUUID).mockReturnValue('new-cover');
  bucket.upload.mockResolvedValue({ data: {}, error: null });
  bucket.remove.mockResolvedValue({ data: [], error: null });
  fileReads(async () => imageBytes('image/jpeg', 4096));
});

test('COM002_GroupImage uploads into the household folder without overwriting, makes it current, then removes the old file', async () => {
  rpc().mockResolvedValueOnce(answer(`${home}/old.png`));
  await expect(changeHouseholdPhoto(home, photo)).resolves.toBe(`${home}/new-cover.jpg`);
  expect(supabase!.storage.from).toHaveBeenCalledWith('household-photos');
  expect(bucket.upload).toHaveBeenCalledWith(`${home}/new-cover.jpg`, expect.any(ArrayBuffer), { contentType: 'image/jpeg', upsert: false });
  expect(rpc()).toHaveBeenCalledWith('set_household_photo', { p_household_id: home, p_object_name: `${home}/new-cover.jpg` });
  expect(bucket.remove).toHaveBeenCalledWith([`${home}/old.png`]);

  // The first photo has nothing to remove.
  bucket.remove.mockClear();
  rpc().mockResolvedValueOnce(answer(null));
  await changeHouseholdPhoto(home, photo);
  expect(bucket.remove).not.toHaveBeenCalled();
});

test('a refused photo is removed again; one whose reply was lost is kept; a bad pick never uploads', async () => {
  rpc().mockResolvedValueOnce(refusal('42501', 'FORBIDDEN'));
  await expect(changeHouseholdPhoto(home, photo)).rejects.toEqual({ code: '42501', message: 'FORBIDDEN' });
  expect(bucket.remove).toHaveBeenCalledWith([`${home}/new-cover.jpg`]);

  bucket.remove.mockClear();
  rpc().mockResolvedValueOnce({ data: null, error: new Error('network request failed') } as never);
  await expect(changeHouseholdPhoto(home, photo)).rejects.toThrow('network request failed');
  expect(bucket.remove).not.toHaveBeenCalled();

  bucket.upload.mockClear();
  await expect(changeHouseholdPhoto(home, { uri: 'file:///cover.heic', mimeType: 'image/heic' })).rejects.toEqual({ code: '22023', message: 'PHOTO_TYPE' });
  await expect(changeHouseholdPhoto(home, { ...photo, fileSize: 10 * 1024 * 1024 + 1 })).rejects.toEqual({ code: '22023', message: 'PHOTO_TOO_LARGE' });
  expect(bucket.upload).not.toHaveBeenCalled();
});

test('removing the photo clears it through the command, then removes the file', async () => {
  rpc().mockResolvedValueOnce(answer(`${home}/old.png`));
  await removeHouseholdPhoto(home);
  expect(rpc()).toHaveBeenCalledWith('set_household_photo', { p_household_id: home, p_object_name: null });
  expect(bucket.remove).toHaveBeenCalledWith([`${home}/old.png`]);
  rpc().mockResolvedValueOnce(refusal('42501', 'FORBIDDEN'));
  await expect(removeHouseholdPhoto(home)).rejects.toEqual({ code: '42501', message: 'FORBIDDEN' });
});

test('the photo is read through a one-hour signed link, or not at all', async () => {
  bucket.createSignedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://signed/cover' }, error: null });
  await expect(householdPhotoUrl(`${home}/a.jpg`)).resolves.toBe('https://signed/cover');
  expect(bucket.createSignedUrl).toHaveBeenCalledWith(`${home}/a.jpg`, 3600);
  bucket.createSignedUrl.mockResolvedValueOnce({ data: null, error: { message: 'Object not found' } });
  await expect(householdPhotoUrl(`${home}/gone.jpg`)).resolves.toBeNull();
  await expect(householdPhotoUrl(null)).resolves.toBeNull();
});

test('photo errors name the cause: admin only, the photo limits, the camera, then the household messages', () => {
  expect(householdPhotoErrorMessage({ code: '42501', message: 'FORBIDDEN' })).toBe('가족 공간 사진은 관리자만 바꿀 수 있어요. 가족 정보를 새로 확인해 주세요.');
  expect(householdPhotoErrorMessage({ code: '22023', message: 'PHOTO_TOO_LARGE' })).toBe('사진은 한 장에 10MB까지 올릴 수 있어요.');
  expect(householdPhotoErrorMessage({ statusCode: '413', message: 'The object exceeded the maximum allowed size' })).toBe('사진은 한 장에 10MB까지 올릴 수 있어요.');
  expect(householdPhotoErrorMessage({ code: '22023', message: 'PHOTO_TYPE' })).toBe('JPG·PNG·WEBP 사진만 올릴 수 있어요.');
  expect(householdPhotoErrorMessage({ code: 'PT404', message: 'PHOTO_NOT_UPLOADED' })).toBe('사진을 올리지 못했어요. 다시 시도해 주세요.');
  expect(householdPhotoErrorMessage({ code: '22023', message: 'CAMERA_DENIED' })).toBe('카메라 권한이 없어요. 기기 설정에서 집모리의 카메라 접근을 허용해 주세요.');
  expect(householdPhotoErrorMessage({ code: '22023', message: 'VALIDATION_ERROR' })).toBe('사진 요청 값을 다시 확인해 주세요.');
  expect(householdPhotoErrorMessage({ code: 'PT409', message: 'CONFLICT' })).toBe('가족 정보가 바뀌었거나 요청이 충돌했어요. 새로고침 후 다시 선택해 주세요.');
});
