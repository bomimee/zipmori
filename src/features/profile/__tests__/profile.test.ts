import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';
import { fileReads, imageBytes, notFoundBytes } from '@/features/photos/__tests__/imageBytes';
import { supabase } from '@/lib/supabase';
import {
  changeProfilePhoto, getMyLook, getMyProfile, importSocialPhoto, leaveHousehold, listMemberProfiles, maxNicknameLength, policyLinks,
  profileErrorMessage, profilePhotoUrl, removeProfilePhoto, setMyFace, updateMyProfile, validateNickname,
} from '../profile';

const bucket = { upload: jest.fn(), remove: jest.fn(), createSignedUrl: jest.fn() };
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn(), from: jest.fn(), storage: { from: jest.fn() } } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));

const me = '11111111-1111-4111-8111-111111111111';
const rpc = () => jest.mocked(supabase!.rpc);
const answer = (data: unknown) => ({ data, error: null }) as never;
const refusal = (code: string, message: string) => ({ data: null, error: { code, message } }) as never;
const photo = { uri: 'file:///me.png', mimeType: 'image/png', fileSize: 2048 };

beforeEach(() => {
  for (const mock of [rpc(), bucket.upload, bucket.remove, bucket.createSignedUrl]) mock.mockReset();
  jest.mocked(supabase!.storage.from).mockReturnValue(bucket as never);
  jest.mocked(randomUUID).mockReturnValue('new-photo');
  bucket.upload.mockResolvedValue({ data: {}, error: null });
  bucket.remove.mockResolvedValue({ data: [], error: null });
  fileReads(async () => imageBytes('image/png', 2048));
  globalThis.fetch = jest.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(2048) })) as never;
});

test('SET001_Nickname accepts 1~30 characters after trimming and no line breaks or tabs', () => {
  expect(validateNickname('  엄마  ')).toBeUndefined();
  expect(validateNickname('가'.repeat(maxNicknameLength))).toBeUndefined();
  // Characters, not UTF-16 units: 30 emoji fit like the server's char_length.
  expect(validateNickname('🏠'.repeat(maxNicknameLength))).toBeUndefined();
  expect(validateNickname('   ')).toBe('닉네임을 입력해 주세요.');
  expect(validateNickname('가'.repeat(maxNicknameLength + 1))).toBe('닉네임은 30자 이하로 입력해 주세요.');
  expect(validateNickname('엄\n마')).toBe('닉네임에는 줄바꿈이나 탭을 넣을 수 없어요.');
  expect(validateNickname('엄\t마')).toBe('닉네임에는 줄바꿈이나 탭을 넣을 수 없어요.');
});

test('SET003 policy pages open only https addresses set at build time', () => {
  expect(policyLinks({ terms: ' https://zipmori.example/terms ', privacy: 'https://zipmori.example/privacy' }))
    .toEqual({ terms: 'https://zipmori.example/terms', privacy: 'https://zipmori.example/privacy' });
  expect(policyLinks({ terms: 'http://zipmori.example/terms', privacy: 'javascript:alert(1)' })).toEqual({ terms: null, privacy: null });
  expect(policyLinks({ terms: '', privacy: undefined })).toEqual({ terms: null, privacy: null });
  expect(policyLinks({ terms: 'https://a b', privacy: 'https://' })).toEqual({ terms: null, privacy: null });
});

test('the profile is read and saved through the RPCs with a trimmed nickname', async () => {
  const saved = { display_name: '엄마', avatar_path: null, created_at: 'c', updated_at: 'u' };
  rpc().mockResolvedValueOnce(answer([saved])).mockResolvedValueOnce(answer([saved])).mockResolvedValueOnce(answer([]));
  await expect(getMyProfile()).resolves.toEqual(saved);
  await expect(updateMyProfile('  엄마 ')).resolves.toEqual(saved);
  await expect(getMyProfile()).resolves.toBeNull();
  expect(rpc().mock.calls).toEqual([['get_my_profile'], ['update_my_profile', { p_display_name: '엄마' }], ['get_my_profile']]);

  rpc().mockResolvedValueOnce(answer([{ user_id: me, display_name: '엄마', avatar_path: null }]));
  await expect(listMemberProfiles('home')).resolves.toEqual([{ user_id: me, display_name: '엄마', avatar_path: null }]);
  expect(rpc()).toHaveBeenLastCalledWith('list_member_profiles', { p_household_id: 'home' });
  rpc().mockResolvedValueOnce(refusal('42501', 'NOT_MEMBER'));
  await expect(listMemberProfiles('home')).rejects.toEqual({ code: '42501', message: 'NOT_MEMBER' });
});

test('SET001_BTN_EditPhoto uploads into my folder without overwriting, makes it current, then removes the old file', async () => {
  rpc().mockResolvedValueOnce(answer(`${me}/old.jpg`));
  await expect(changeProfilePhoto(me, photo)).resolves.toBe(`${me}/new-photo.png`);
  expect(supabase!.storage.from).toHaveBeenCalledWith('profile-photos');
  expect(bucket.upload).toHaveBeenCalledWith(`${me}/new-photo.png`, expect.any(ArrayBuffer), { contentType: 'image/png', upsert: false });
  expect(rpc()).toHaveBeenCalledWith('set_profile_photo', { p_object_name: `${me}/new-photo.png` });
  expect(bucket.remove).toHaveBeenCalledWith([`${me}/old.jpg`]);

  // No previous photo, or a failed clean-up of it, still succeeds.
  bucket.remove.mockClear();
  rpc().mockResolvedValueOnce(answer(null));
  await expect(changeProfilePhoto(me, photo)).resolves.toBe(`${me}/new-photo.png`);
  expect(bucket.remove).not.toHaveBeenCalled();
  rpc().mockResolvedValueOnce(answer(`${me}/old.jpg`));
  bucket.remove.mockRejectedValueOnce(new Error('offline'));
  await expect(changeProfilePhoto(me, photo)).resolves.toBe(`${me}/new-photo.png`);
});

test('a refused photo is removed again, but one whose reply was lost is kept since it may already be current', async () => {
  rpc().mockResolvedValueOnce(refusal('PT404', 'PHOTO_NOT_UPLOADED'));
  await expect(changeProfilePhoto(me, photo)).rejects.toEqual({ code: 'PT404', message: 'PHOTO_NOT_UPLOADED' });
  expect(bucket.remove).toHaveBeenCalledWith([`${me}/new-photo.png`]);

  bucket.remove.mockClear();
  rpc().mockResolvedValueOnce({ data: null, error: { code: '', message: 'TypeError: Network request failed' } } as never);
  await expect(changeProfilePhoto(me, photo)).rejects.toMatchObject({ message: 'TypeError: Network request failed' });
  expect(bucket.remove).not.toHaveBeenCalled();

  // A failed upload never reaches the RPC; a wrong type is refused before any upload.
  rpc().mockClear();
  bucket.upload.mockClear();
  bucket.upload.mockResolvedValueOnce({ data: null, error: { message: 'mime type image/gif is not supported' } });
  await expect(changeProfilePhoto(me, photo)).rejects.toMatchObject({ message: 'mime type image/gif is not supported' });
  await expect(changeProfilePhoto(me, { uri: 'file:///me.gif', mimeType: 'image/gif' })).rejects.toEqual({ code: '22023', message: 'PHOTO_TYPE' });
  expect(rpc()).not.toHaveBeenCalled();
  expect(bucket.upload).toHaveBeenCalledTimes(1);
});

test('removing the photo clears it first and then deletes the old file; links are signed for an hour', async () => {
  rpc().mockResolvedValueOnce(answer(`${me}/old.jpg`));
  await removeProfilePhoto();
  expect(rpc()).toHaveBeenCalledWith('set_profile_photo', { p_object_name: null });
  expect(bucket.remove).toHaveBeenCalledWith([`${me}/old.jpg`]);

  await expect(profilePhotoUrl(null)).resolves.toBeNull();
  bucket.createSignedUrl.mockResolvedValueOnce({ data: { signedUrl: 'https://signed/me' }, error: null });
  await expect(profilePhotoUrl(`${me}/a.jpg`)).resolves.toBe('https://signed/me');
  expect(bucket.createSignedUrl).toHaveBeenCalledWith(`${me}/a.jpg`, 3600);
  bucket.createSignedUrl.mockResolvedValueOnce({ data: null, error: { message: 'Object not found' } });
  await expect(profilePhotoUrl(`${me}/gone.jpg`)).resolves.toBeNull();
  bucket.createSignedUrl.mockRejectedValueOnce(new Error('offline'));
  await expect(profilePhotoUrl(`${me}/a.jpg`)).resolves.toBeNull();
});

test('leaving sends the confirmation request ID, so a retry gets the first receipt (D-08)', async () => {
  rpc().mockResolvedValueOnce(answer({ household_id: 'home', left: true, closed: false }));
  await expect(leaveHousehold('home', 'request')).resolves.toEqual({ household_id: 'home', left: true, closed: false });
  expect(rpc()).toHaveBeenCalledWith('leave_household', { p_request_id: 'request', p_household_id: 'home' });
  rpc().mockResolvedValueOnce(refusal('22023', 'TRANSFER_ADMIN_FIRST'));
  await expect(leaveHousehold('home', 'request')).rejects.toEqual({ code: '22023', message: 'TRANSFER_ADMIN_FIRST' });
});

test('profile errors explain what to do next', () => {
  expect(profileErrorMessage({ code: '22023', message: 'TRANSFER_ADMIN_FIRST' })).toBe('다른 구성원이 있으면 관리자를 먼저 넘겨야 나갈 수 있어요.');
  expect(profileErrorMessage({ code: '42501', message: 'NOT_MEMBER' })).toBe('이미 이 가족 공간의 구성원이 아니에요. 가족 정보를 새로 확인해 주세요.');
  expect(profileErrorMessage({ code: '22023', message: 'CAMERA_DENIED' })).toMatch(/카메라 권한이 없어요/);
  expect(profileErrorMessage({ code: '22023', message: 'PHOTO_TOO_LARGE' })).toMatch(/10MB/);
  expect(profileErrorMessage({ code: '22023', message: 'PHOTO_REQUIRED' })).toBe('먼저 프로필 사진을 정해 주세요.');
  expect(profileErrorMessage({ code: '22023', message: 'SOCIAL_PHOTO_UNREADABLE' })).toMatch(/프로필 사진을 가져오지 못했어요/);
  expect(profileErrorMessage({ code: '42501', message: 'NOT_SIGNED_IN' })).toBe('로그인이 필요해요. 다시 로그인해 주세요.');
  expect(profileErrorMessage({ code: '22023', message: 'VALIDATION_ERROR' })).toBe('입력한 값을 다시 확인해 주세요.');
  expect(profileErrorMessage({ code: 'PT409', message: 'CONFLICT' })).toBe('다른 요청과 겹쳤어요. 화면을 새로 확인해 주세요.');
  expect(profileErrorMessage({ code: 'PGRST202', message: 'x' })).toMatch(/서버에 이 기능이 아직 준비되지 않았어요/);
  expect(profileErrorMessage(new Error('Network request failed'))).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(profileErrorMessage({ code: 'XX000', message: 'boom' })).toBe('요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
});

// A fetch answer for a picture on the web: its bytes and headers.
const picture = (type: string | null, bytes = 2048, extra: { ok?: boolean; length?: number; body?: ArrayBuffer } = {}) => ({
  ok: extra.ok ?? true,
  headers: { get: (name: string) => (name === 'content-type' ? type : name === 'content-length' && extra.length ? String(extra.length) : null) },
  arrayBuffer: async () => extra.body ?? imageBytes(type?.startsWith('image/webp') ? 'image/webp' : type?.startsWith('image/png') ? 'image/png' : 'image/jpeg', bytes),
});

test('S18-J·K a social login\'s picture is copied into my photo folder and made current with its login, like a picked photo', async () => {
  const kakao = 'https://k.kakaocdn.net/dn/me.jpg';
  jest.mocked(globalThis.fetch).mockResolvedValueOnce(picture('image/jpeg; charset=binary') as never);
  rpc().mockResolvedValueOnce(answer(`${me}/old.png`));
  jest.mocked(randomUUID).mockReturnValue('kakao');
  await expect(importSocialPhoto(me, { provider: 'kakao', url: kakao })).resolves.toBe(`${me}/kakao.jpg`);
  expect(globalThis.fetch).toHaveBeenCalledWith(kakao);
  expect(bucket.upload).toHaveBeenCalledWith(`${me}/kakao.jpg`, expect.any(ArrayBuffer), { contentType: 'image/jpeg', upsert: false });
  expect(rpc()).toHaveBeenCalledWith('set_social_profile_photo', { p_object_name: `${me}/kakao.jpg`, p_provider: 'kakao' });
  expect(rpc()).toHaveBeenCalledTimes(1);
  expect(bucket.remove).toHaveBeenCalledWith([`${me}/old.png`]);

  // Google's address has no extension: the answer's type decides.
  jest.mocked(globalThis.fetch).mockResolvedValueOnce(picture('image/webp') as never);
  rpc().mockResolvedValueOnce(answer(null));
  await expect(importSocialPhoto(me, { provider: 'google', url: 'https://lh3.googleusercontent.com/a/x=s512-c' })).resolves.toBe(`${me}/kakao.webp`);
  expect(rpc()).toHaveBeenLastCalledWith('set_social_profile_photo', { p_object_name: `${me}/kakao.webp`, p_provider: 'google' });
});

test('S18-K before migration 30 the picture is kept without its login; other refusals are not retried', async () => {
  const url = 'https://k.kakaocdn.net/dn/me.jpg';
  jest.mocked(globalThis.fetch).mockResolvedValue(picture('image/jpeg') as never);
  rpc().mockResolvedValueOnce(refusal('PGRST202', 'Could not find the function public.set_social_profile_photo'))
    .mockResolvedValueOnce(answer(null));
  await expect(importSocialPhoto(me, { provider: 'kakao', url })).resolves.toBe(`${me}/new-photo.jpg`);
  expect(rpc()).toHaveBeenLastCalledWith('set_profile_photo', { p_object_name: `${me}/new-photo.jpg` });
  expect(bucket.remove).not.toHaveBeenCalledWith([`${me}/new-photo.jpg`]);

  rpc().mockReset();
  rpc().mockResolvedValueOnce(refusal('22023', 'VALIDATION_ERROR'));
  await expect(importSocialPhoto(me, { provider: 'kakao', url })).rejects.toEqual({ code: '22023', message: 'VALIDATION_ERROR' });
  expect(rpc()).toHaveBeenCalledTimes(1);
  expect(bucket.remove).toHaveBeenCalledWith([`${me}/new-photo.jpg`]);
});

test('S18-K a Kakao picture the browser cannot read comes from Kakao\'s thumbnail server; the app reads the original first', async () => {
  const original = 'https://k.kakaocdn.net/dn/abc/img_640x640.jpg';
  const thumbnail = 'https://img1.kakaocdn.net/thumb/R640x640.q70/?fname=http%3A%2F%2Fk.kakaocdn.net%2Fdn%2Fabc%2Fimg_640x640.jpg';
  const fetched = () => jest.mocked(globalThis.fetch).mock.calls.map(([url]) => url);
  try {
    // The app: the original first; when it cannot be read, the thumbnail.
    jest.mocked(globalThis.fetch).mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(picture('image/jpeg') as never);
    rpc().mockResolvedValueOnce(answer(null));
    await expect(importSocialPhoto(me, { provider: 'kakao', url: original })).resolves.toBe(`${me}/new-photo.jpg`);
    expect(fetched()).toEqual([original, thumbnail]);

    // The web: the thumbnail first, which sends the CORS header the original server leaves out.
    jest.replaceProperty(Platform, 'OS', 'web');
    jest.mocked(globalThis.fetch).mockClear().mockResolvedValueOnce(picture('image/jpeg') as never);
    rpc().mockResolvedValueOnce(answer(null));
    await expect(importSocialPhoto(me, { provider: 'kakao', url: original })).resolves.toBe(`${me}/new-photo.jpg`);
    expect(fetched()).toEqual([thumbnail]);
    expect(rpc()).toHaveBeenLastCalledWith('set_social_profile_photo', { p_object_name: `${me}/new-photo.jpg`, p_provider: 'kakao' });

    // A picture that is read but refused stops there; only an unreadable one moves on.
    jest.mocked(globalThis.fetch).mockClear().mockResolvedValueOnce(picture('image/gif') as never);
    await expect(importSocialPhoto(me, { provider: 'kakao', url: original })).rejects.toEqual({ code: '22023', message: 'PHOTO_TYPE' });
    expect(fetched()).toEqual([thumbnail]);

    // Neither readable: one message.
    jest.mocked(globalThis.fetch).mockClear().mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(importSocialPhoto(me, { provider: 'kakao', url: original })).rejects.toEqual({ code: '22023', message: 'SOCIAL_PHOTO_UNREADABLE' });
    expect(fetched()).toEqual([thumbnail, original]);
  } finally {
    jest.restoreAllMocks();
  }
});

test('S18-J a picture that cannot be read, is not JPG·PNG·WEBP or is over 10MB is refused before any upload', async () => {
  const url = 'https://k.kakaocdn.net/dn/me.jpg';
  const refused = async (answerOrError: unknown, expected: object) => {
    if (answerOrError instanceof Error) jest.mocked(globalThis.fetch).mockRejectedValueOnce(answerOrError);
    else jest.mocked(globalThis.fetch).mockResolvedValueOnce(answerOrError as never);
    await expect(importSocialPhoto(me, { provider: 'kakao', url })).rejects.toEqual(expected);
  };
  const unreadable = { code: '22023', message: 'SOCIAL_PHOTO_UNREADABLE' };
  await refused(new Error('Network request failed'), unreadable);
  await refused(picture('image/jpeg', 2048, { ok: false }), unreadable);
  await refused(picture('image/jpeg', 0), unreadable);
  // S22-H: an answer labelled as a picture whose bytes are no image is refused too.
  await refused(picture('image/jpeg', 2048, { body: notFoundBytes() }), unreadable);
  await refused(picture('image/gif'), { code: '22023', message: 'PHOTO_TYPE' });
  await refused(picture('text/html'), { code: '22023', message: 'PHOTO_TYPE' });
  await refused(picture('image/png', 2048, { length: 11 * 1024 * 1024 }), { code: '22023', message: 'PHOTO_TOO_LARGE' });
  await refused(picture('image/png', 10 * 1024 * 1024 + 1), { code: '22023', message: 'PHOTO_TOO_LARGE' });
  expect(bucket.upload).not.toHaveBeenCalled();
  expect(rpc()).not.toHaveBeenCalled();
});

test('S18-J·K my choice and photo source are read from my own row and saved through the command; older servers lack them', async () => {
  const query = { select: jest.fn(), eq: jest.fn(), maybeSingle: jest.fn() };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  jest.mocked(supabase!.from).mockReturnValue(query as never);
  const missing = (column: string) => ({ data: null, error: { code: '42703', message: `column profiles.${column} does not exist` } });
  query.maybeSingle.mockResolvedValueOnce({ data: { face: 'photo', photo_source: 'kakao' }, error: null })
    .mockResolvedValueOnce({ data: { face: 'avatar', photo_source: null }, error: null })
    .mockResolvedValueOnce({ data: { face: 'photo', photo_source: 'apple' }, error: null })
    .mockResolvedValueOnce({ data: { face: 'sticker', photo_source: 'upload' }, error: null })
    // Migration 29 without 30: the source column is missing, the face is read alone.
    .mockResolvedValueOnce(missing('photo_source')).mockResolvedValueOnce({ data: { face: 'photo' }, error: null })
    // Before 29: neither column.
    .mockResolvedValueOnce(missing('photo_source')).mockResolvedValueOnce(missing('face'))
    .mockResolvedValueOnce({ data: null, error: { code: '', message: 'Network request failed' } });
  await expect(getMyLook(me)).resolves.toEqual({ face: 'photo', origin: 'kakao' });
  expect(supabase!.from).toHaveBeenCalledWith('profiles');
  expect(query.select).toHaveBeenCalledWith('face, photo_source');
  expect(query.eq).toHaveBeenCalledWith('user_id', me);
  await expect(getMyLook(me)).resolves.toEqual({ face: 'avatar', origin: null });
  await expect(getMyLook(me)).resolves.toEqual({ face: 'photo', origin: null });
  await expect(getMyLook(me)).resolves.toBeNull();
  await expect(getMyLook(me)).resolves.toEqual({ face: 'photo', origin: null });
  expect(query.select).toHaveBeenLastCalledWith('face');
  await expect(getMyLook(me)).resolves.toBeNull();
  await expect(getMyLook(me)).rejects.toMatchObject({ message: 'Network request failed' });

  rpc().mockResolvedValueOnce(answer('avatar')).mockResolvedValueOnce(refusal('22023', 'PHOTO_REQUIRED'));
  await expect(setMyFace('avatar')).resolves.toBe('avatar');
  expect(rpc()).toHaveBeenCalledWith('set_my_face', { p_face: 'avatar' });
  await expect(setMyFace('photo')).rejects.toEqual({ code: '22023', message: 'PHOTO_REQUIRED' });
});
