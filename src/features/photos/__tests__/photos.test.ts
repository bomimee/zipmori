import { randomUUID } from 'expo-crypto';
import { supabase } from '@/lib/supabase';
import { deletePhoto, listPhotos, maxPhotoBytes, photoErrorMessage, photoTypeOf, uploadPhoto } from '../photos';

const bucket = { upload: jest.fn(), remove: jest.fn(), createSignedUrls: jest.fn() };
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn(), storage: { from: jest.fn() } } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const target = { kind: 'ITEM' as const, id: 'item' };
const reservation = { household_id: 'home', photo_id: 'photo', object_name: 'home/photo.jpg' };
const fileOf = (bytes: number) => jest.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(bytes) }));

beforeEach(() => {
  for (const mock of [rpc(), bucket.upload, bucket.remove, bucket.createSignedUrls]) mock.mockReset();
  jest.mocked(supabase!.storage.from).mockReturnValue(bucket as never);
  let id = 0;
  jest.mocked(randomUUID).mockImplementation(() => `request-${++id}`);
  globalThis.fetch = fileOf(1024) as never;
});

test('only JPG, PNG and WEBP photos are accepted, by type or else by file name', () => {
  expect(photoTypeOf({ uri: 'file:///a.heic', mimeType: 'image/jpeg' })).toBe('image/jpeg');
  expect(photoTypeOf({ uri: 'x', mimeType: 'image/jpg' })).toBe('image/jpeg');
  expect(photoTypeOf({ uri: 'x', mimeType: 'IMAGE/PNG' })).toBe('image/png');
  expect(photoTypeOf({ uri: 'x', mimeType: 'image/webp' })).toBe('image/webp');
  expect(photoTypeOf({ uri: 'file:///a.jpg', mimeType: 'image/heic' })).toBeNull();
  expect(photoTypeOf({ uri: 'x', mimeType: 'image/gif' })).toBeNull();
  expect(photoTypeOf({ uri: 'file:///photos/A.JPEG' })).toBe('image/jpeg');
  expect(photoTypeOf({ uri: 'blob:abc', fileName: 'shelf.png' })).toBe('image/png');
  expect(photoTypeOf({ uri: 'https://x/y.webp?token=1' })).toBe('image/webp');
  expect(photoTypeOf({ uri: 'blob:abc' })).toBeNull();
});

test('ITM002_Photo: an upload reserves a slot, stores the file there without overwriting and confirms it', async () => {
  rpc().mockResolvedValueOnce({ data: reservation, error: null } as never).mockResolvedValueOnce({ data: reservation, error: null } as never);
  bucket.upload.mockResolvedValue({ data: {}, error: null });
  await expect(uploadPhoto({ householdId: 'home', target, photo: { uri: 'file:///a.jpg', mimeType: 'image/jpeg', fileSize: 1024 } }))
    .resolves.toEqual(reservation);
  expect(rpc().mock.calls).toEqual([
    ['begin_photo_upload', { p_request_id: 'request-1', p_household_id: 'home', p_target_kind: 'ITEM', p_target_id: 'item', p_content_type: 'image/jpeg' }],
    ['complete_photo_upload', { p_request_id: 'request-2', p_household_id: 'home', p_photo_id: 'photo' }],
  ]);
  expect(supabase!.storage.from).toHaveBeenCalledWith('item-photos');
  expect(bucket.upload).toHaveBeenCalledWith('home/photo.jpg', expect.any(ArrayBuffer), { contentType: 'image/jpeg', upsert: false });
  expect(bucket.remove).not.toHaveBeenCalled();
});

test('photos over 10 MB, of other types or unreadable are refused before anything is reserved', async () => {
  const upload = (photo: Parameters<typeof uploadPhoto>[0]['photo']) => uploadPhoto({ householdId: 'home', target, photo });
  await expect(upload({ uri: 'file:///a.gif', mimeType: 'image/gif' })).rejects.toEqual({ code: '22023', message: 'PHOTO_TYPE' });
  await expect(upload({ uri: 'file:///a.jpg', mimeType: 'image/jpeg', fileSize: maxPhotoBytes + 1 })).rejects.toEqual({ code: '22023', message: 'PHOTO_TOO_LARGE' });
  // The size the picker reports may be missing; the bytes read decide.
  globalThis.fetch = fileOf(maxPhotoBytes + 1) as never;
  await expect(upload({ uri: 'file:///a.jpg', mimeType: 'image/jpeg' })).rejects.toEqual({ code: '22023', message: 'PHOTO_TOO_LARGE' });
  globalThis.fetch = fileOf(0) as never;
  await expect(upload({ uri: 'file:///a.jpg', mimeType: 'image/jpeg' })).rejects.toEqual({ code: '22023', message: 'PHOTO_UNREADABLE' });
  globalThis.fetch = jest.fn(async () => { throw new Error('gone'); }) as never;
  await expect(upload({ uri: 'file:///a.jpg', mimeType: 'image/jpeg' })).rejects.toEqual({ code: '22023', message: 'PHOTO_UNREADABLE' });
  globalThis.fetch = fileOf(maxPhotoBytes) as never;
  rpc().mockResolvedValue({ data: null, error: { code: '22023', message: 'PHOTO_LIMIT' } } as never);
  await expect(upload({ uri: 'file:///a.jpg', mimeType: 'image/jpeg' })).rejects.toEqual({ code: '22023', message: 'PHOTO_LIMIT' });
  expect(rpc()).toHaveBeenCalledTimes(1);
  expect(bucket.upload).not.toHaveBeenCalled();
});

test('a failed upload or confirmation releases the reservation and its file, then reports the first error', async () => {
  const storageError = { statusCode: '413', message: 'The object exceeded the maximum allowed size' };
  rpc().mockResolvedValueOnce({ data: reservation, error: null } as never).mockResolvedValue({ data: {}, error: null } as never);
  bucket.upload.mockResolvedValueOnce({ data: null, error: storageError });
  bucket.remove.mockResolvedValue({ data: [], error: null });
  await expect(uploadPhoto({ householdId: 'home', target, photo: { uri: 'file:///a.png', mimeType: 'image/png' } })).rejects.toBe(storageError);
  expect(rpc().mock.calls.slice(1)).toEqual([['delete_photo', { p_request_id: 'request-2', p_household_id: 'home', p_photo_id: 'photo' }]]);
  expect(bucket.remove).toHaveBeenCalledWith(['home/photo.jpg']);
  expect(photoErrorMessage(storageError)).toBe('사진은 한 장에 10MB까지 올릴 수 있어요.');

  rpc().mockReset();
  bucket.remove.mockReset();
  const notUploaded = { code: '22023', message: 'PHOTO_NOT_UPLOADED' };
  rpc().mockResolvedValueOnce({ data: reservation, error: null } as never)
    .mockResolvedValueOnce({ data: null, error: notUploaded } as never)
    .mockRejectedValueOnce(new TypeError('Network request failed'));
  bucket.upload.mockResolvedValueOnce({ data: {}, error: null });
  bucket.remove.mockRejectedValueOnce(new TypeError('Network request failed'));
  // Release failures are left to the server clean-up job; the user sees why the upload failed.
  await expect(uploadPhoto({ householdId: 'home', target, photo: { uri: 'file:///a.jpg' } })).rejects.toBe(notUploaded);
  expect(rpc().mock.calls.map(([name]) => name)).toEqual(['begin_photo_upload', 'complete_photo_upload', 'delete_photo']);
  expect(bucket.remove).toHaveBeenCalledTimes(1);
});

test('ITM003_Photos: listed photos carry signed links; one that cannot be signed stays listed without a link', async () => {
  const row = (id: string) => ({ id, object_name: `home/${id}.jpg`, content_type: 'image/jpeg', created_by: 'me', created_at: '2026-12-11T00:00:00Z' });
  rpc().mockResolvedValueOnce({ data: [row('a'), row('b')], error: null } as never);
  bucket.createSignedUrls.mockResolvedValueOnce({ data: [
    { path: 'home/a.jpg', signedUrl: 'https://storage/a?token=t', error: null },
    { path: 'home/b.jpg', signedUrl: '', error: 'Object not found' },
  ], error: null });
  await expect(listPhotos('home', { kind: 'LOCATION', id: 'room' })).resolves.toEqual([
    { ...row('a'), url: 'https://storage/a?token=t' }, { ...row('b'), url: null },
  ]);
  expect(rpc()).toHaveBeenCalledWith('list_photos', { p_household_id: 'home', p_target_kind: 'LOCATION', p_target_id: 'room' });
  expect(bucket.createSignedUrls).toHaveBeenCalledWith(['home/a.jpg', 'home/b.jpg'], 3600);

  rpc().mockResolvedValueOnce({ data: [], error: null } as never);
  await expect(listPhotos('home', target)).resolves.toEqual([]);
  expect(bucket.createSignedUrls).toHaveBeenCalledTimes(1);
  rpc().mockResolvedValueOnce({ data: [row('a')], error: null } as never);
  bucket.createSignedUrls.mockResolvedValueOnce({ data: null, error: { message: 'down' } });
  await expect(listPhotos('home', target)).resolves.toEqual([{ ...row('a'), url: null }]);
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'missing' } } as never);
  await expect(listPhotos('home', target)).rejects.toEqual({ code: 'PGRST202', message: 'missing' });
});

test('deleting a photo removes its file afterwards, and a failed removal is not the user\'s error', async () => {
  const receipt = { household_id: 'home', photo_id: 'photo', object_name: 'home/photo.jpg', deleted: true };
  rpc().mockResolvedValue({ data: receipt, error: null } as never);
  bucket.remove.mockResolvedValueOnce({ data: [], error: null }).mockRejectedValueOnce(new TypeError('Network request failed'));
  await expect(deletePhoto({ householdId: 'home', photoId: 'photo' }, 'delete-request')).resolves.toEqual(receipt);
  await expect(deletePhoto({ householdId: 'home', photoId: 'photo' }, 'delete-request')).resolves.toEqual(receipt);
  expect(rpc()).toHaveBeenCalledWith('delete_photo', { p_request_id: 'delete-request', p_household_id: 'home', p_photo_id: 'photo' });
  expect(bucket.remove).toHaveBeenNthCalledWith(2, ['home/photo.jpg']);
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PT404', message: 'NOT_FOUND' } } as never);
  await expect(deletePhoto({ householdId: 'home', photoId: 'gone' }, 'r')).rejects.toEqual({ code: 'PT404', message: 'NOT_FOUND' });
  expect(bucket.remove).toHaveBeenCalledTimes(2);
});

test('photo errors read as next steps', () => {
  expect(photoErrorMessage({ code: '22023', message: 'PHOTO_LIMIT' })).toBe('사진은 5장까지 올릴 수 있어요. 다른 사진을 삭제한 뒤 추가해 주세요.');
  expect(photoErrorMessage({ code: '22023', message: 'PHOTO_TYPE' })).toBe('JPG·PNG·WEBP 사진만 올릴 수 있어요.');
  expect(photoErrorMessage({ statusCode: '415', message: 'mime type image/gif is not supported' })).toBe('JPG·PNG·WEBP 사진만 올릴 수 있어요.');
  expect(photoErrorMessage({ code: 'PT404', message: 'TARGET_NOT_FOUND' })).toBe('물건이나 장소가 삭제돼 사진을 바꿀 수 없어요. 화면을 새로 확인해 주세요.');
  expect(photoErrorMessage({ code: 'PT404', message: 'NOT_FOUND' })).toBe('사진을 찾을 수 없어요. 이미 삭제됐을 수 있어요.');
  expect(photoErrorMessage({ code: '42501', message: 'FORBIDDEN' })).toBe('이 가족 공간의 사진에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  expect(photoErrorMessage({ code: 'PGRST202', message: 'x' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(photoErrorMessage(new TypeError('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(photoErrorMessage(new Error('?'))).toBe('사진 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
});
