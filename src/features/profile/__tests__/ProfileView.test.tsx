import type { Session } from '@supabase/supabase-js';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listIdentities } from '@/features/auth/socialAuth';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useReloadMemberNames } from '@/features/household/MemberNames';
import { useHouseholdMembers } from '@/features/household/useMembers';
import type { PickResult } from '@/features/photos/pickPhoto';
import { ProfileView } from '../ProfileView';
import {
  changeProfilePhoto, getMyLook, getMyProfile, importSocialPhoto, profilePhotoUrl, removeProfilePhoto, setMyFace, updateMyProfile, type Profile,
} from '../profile';

// Real Reusables components; only the profile API, the household context and the photo picker are replaced.
jest.setTimeout(30_000);
jest.mock('@/features/household/HouseholdProvider', () => ({ useHousehold: jest.fn() }));
jest.mock('@/features/household/MemberNames', () => ({ useReloadMemberNames: jest.fn() }));
jest.mock('@/features/household/useMembers', () => ({ useHouseholdMembers: jest.fn() }));
jest.mock('@/features/photos/pickPhoto', () => ({ pickPhoto: jest.fn() }));
jest.mock('@/features/auth/socialAuth', () => ({ ...jest.requireActual('@/features/auth/socialAuth'), listIdentities: jest.fn() }));
jest.mock('../profile', () => ({
  ...jest.requireActual('../profile'),
  getMyProfile: jest.fn(), updateMyProfile: jest.fn(), profilePhotoUrl: jest.fn(), changeProfilePhoto: jest.fn(), removeProfilePhoto: jest.fn(),
  getMyLook: jest.fn(), setMyFace: jest.fn(), importSocialPhoto: jest.fn(),
}));

const me = '11111111-1111-4111-8111-111111111111';
const home = { id: 'home', name: '우리 가족', version: 1 };
const session = {
  user: { id: me, email: 'me@example.com', created_at: '2026-11-19T00:00:00Z', user_metadata: { display_name: ' 엄마 ' } },
} as unknown as Session;
const stored = (extra: Partial<Profile> = {}): Profile => ({ display_name: null, avatar_path: null, created_at: 'c', updated_at: 'u', ...extra });
const picked: PickResult = { kind: 'picked', photo: { uri: 'file:///me.jpg', mimeType: 'image/jpeg', fileSize: 1024 } };
const reloadNames = jest.fn();
const nicknameField = () => screen.getByLabelText('닉네임 (1~30자)');

async function show(choosePhoto = jest.fn<Promise<PickResult>, ['library' | 'camera']>()) {
  const onAccountSettings = jest.fn();
  const view = await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <ProfileView session={session} onAccountSettings={onAccountSettings} choosePhoto={choosePhoto} />
  </SafeAreaProvider>);
  return { view, choosePhoto, onAccountSettings };
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(useHousehold).mockReturnValue({ selected: home } as never);
  jest.mocked(useReloadMemberNames).mockReturnValue(reloadNames);
  jest.mocked(useHouseholdMembers).mockReturnValue({
    members: [{ household_id: home.id, user_id: me, role: 'ADMIN', joined_at: '2026-11-19T00:00:00Z' }], status: 'ready', error: '', missing: false, retry: jest.fn(),
  } as never);
  jest.mocked(getMyProfile).mockResolvedValue(stored());
  jest.mocked(profilePhotoUrl).mockResolvedValue(null);
  // A server before migration 29 and no social login: the screen as it was before S18-J.
  jest.mocked(getMyLook).mockResolvedValue(null);
  jest.mocked(listIdentities).mockResolvedValue([]);
});
afterEach(() => { jest.restoreAllMocks(); });

test('SET-001 suggests the sign-up name until a nickname is saved and shows the account details read-only', async () => {
  const { onAccountSettings } = await show();
  expect(await screen.findByDisplayValue('엄마')).toBeTruthy();
  expect(screen.getByText('정하기 전에는 계정 앞자리로 보여요.')).toBeTruthy();
  // S22-G-B: who sees an uploaded photo is still said, in one line with the file limits.
  expect(screen.getByText('JPG·PNG·WEBP, 10MB까지예요. 올린 사진은 내가 속한 모든 가족 공간에 보여요.')).toBeTruthy();
  expect(screen.getByText('이메일: me@example.com')).toBeTruthy();
  expect(screen.getByText(`가입일: ${new Date('2026-11-19T00:00:00Z').toLocaleDateString('ko-KR')}`)).toBeTruthy();
  expect(screen.getByText('역할: 우리 가족 관리자')).toBeTruthy();
  expect(screen.getByText('아직 프로필 사진이 없어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '사진 지우기' })).toBeNull();
  expect(useHouseholdMembers).toHaveBeenCalledWith(home.id, 0);
  await fireEvent.press(screen.getByRole('button', { name: '계정 설정' }));
  expect(onAccountSettings).toHaveBeenCalledTimes(1);
});

test('SET001_BTN_Save checks 1~30 characters first, then saves and refreshes the names shown to the family', async () => {
  jest.mocked(getMyProfile).mockResolvedValueOnce(stored({ display_name: '엄마' })).mockResolvedValue(stored({ display_name: '우리 엄마' }));
  jest.mocked(updateMyProfile).mockResolvedValue(stored({ display_name: '우리 엄마' }));
  await show();
  expect(await screen.findByDisplayValue('엄마')).toBeTruthy();
  expect(screen.queryByText('정하기 전에는 계정 앞자리로 보여요.')).toBeNull();

  await fireEvent.changeText(nicknameField(), '   ');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('닉네임을 입력해 주세요.')).toBeTruthy();
  await fireEvent.changeText(nicknameField(), '가'.repeat(31));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('닉네임은 30자 이하로 입력해 주세요.')).toBeTruthy();
  expect(updateMyProfile).not.toHaveBeenCalled();

  await fireEvent.changeText(nicknameField(), ' 우리 엄마 ');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('닉네임을 저장했어요. 모든 가족 공간에서 이 이름으로 보여요.')).toBeTruthy();
  expect(updateMyProfile).toHaveBeenCalledWith(' 우리 엄마 ');
  expect(reloadNames).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(nicknameField().props.value).toBe('우리 엄마'));
  expect(screen.queryByText('닉네임은 30자 이하로 입력해 주세요.')).toBeNull();
});

test('a refused save shows the reason and keeps what was typed', async () => {
  jest.mocked(updateMyProfile).mockRejectedValue({ code: '22023', message: 'VALIDATION_ERROR' });
  await show();
  await fireEvent.changeText(await screen.findByLabelText('닉네임 (1~30자)'), '아빠');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('입력한 값을 다시 확인해 주세요.')).toBeTruthy();
  expect(nicknameField().props.value).toBe('아빠');
  expect(reloadNames).not.toHaveBeenCalled();
});

test('SET001_BTN_EditPhoto changes the photo from the album without losing a nickname being typed', async () => {
  jest.mocked(getMyProfile).mockResolvedValueOnce(stored({ display_name: '엄마' }))
    .mockResolvedValue(stored({ display_name: '엄마', avatar_path: `${me}/new.jpg` }));
  jest.mocked(profilePhotoUrl).mockImplementation(async (path) => (path ? `https://signed/${path}` : null));
  jest.mocked(changeProfilePhoto).mockResolvedValue(`${me}/new.jpg`);
  const choosePhoto = jest.fn().mockResolvedValue(picked);
  await show(choosePhoto);
  await fireEvent.changeText(await screen.findByLabelText('닉네임 (1~30자)'), '아직 안 저장한 이름');
  await fireEvent.press(screen.getByRole('button', { name: '앨범에서 사진 고르기' }));
  expect(await screen.findByText('프로필 사진을 바꿨어요. 가족에게 이 사진으로 보여요.')).toBeTruthy();
  expect(choosePhoto).toHaveBeenCalledWith('library');
  expect(changeProfilePhoto).toHaveBeenCalledWith(me, picked.kind === 'picked' && picked.photo);
  expect((await screen.findByLabelText('내 프로필 사진')).props.source).toEqual({ uri: `https://signed/${me}/new.jpg` });
  expect(nicknameField().props.value).toBe('아직 안 저장한 이름');
  expect(reloadNames).toHaveBeenCalledTimes(1);

  jest.mocked(getMyProfile).mockResolvedValue(stored({ display_name: '엄마' }));
  await fireEvent.press(screen.getByRole('button', { name: '사진 지우기' }));
  expect(await screen.findByText('프로필 사진을 지웠어요. 가족에게 집모리 아바타로 보여요.')).toBeTruthy();
  expect(reloadNames).toHaveBeenCalledTimes(2);
  expect(removeProfilePhoto).toHaveBeenCalledTimes(1);
  expect(await screen.findByText('아직 프로필 사진이 없어요.')).toBeTruthy();
});

test('a camera without permission explains how to allow it; a cancelled pick changes nothing', async () => {
  const choosePhoto = jest.fn().mockResolvedValueOnce({ kind: 'denied' }).mockResolvedValueOnce({ kind: 'canceled' });
  await show(choosePhoto);
  await fireEvent.press(await screen.findByRole('button', { name: '사진 찍기' }));
  expect(await screen.findByText('카메라 권한이 없어요. 기기 설정에서 집모리의 카메라 접근을 허용해 주세요.')).toBeTruthy();
  expect(choosePhoto).toHaveBeenLastCalledWith('camera');
  await fireEvent.press(screen.getByRole('button', { name: '앨범에서 사진 고르기' }));
  await waitFor(() => expect(choosePhoto).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText(/카메라 권한이 없어요/)).toBeNull());
  expect(screen.queryByText(/프로필 사진을 바꿨어요/)).toBeNull();
  expect(changeProfilePhoto).not.toHaveBeenCalled();
});

// S22-H: before the fix the phone stored "File not found" as the photo; such a file cannot be drawn.
test('a stored photo that cannot be drawn asks for a new one instead of an empty circle, and a new photo shows', async () => {
  jest.mocked(getMyProfile).mockResolvedValueOnce(stored({ avatar_path: `${me}/broken.jpg` }))
    .mockResolvedValue(stored({ avatar_path: `${me}/new.jpg` }));
  jest.mocked(profilePhotoUrl).mockImplementation(async (path) => (path ? `https://signed/${path}` : null));
  jest.mocked(changeProfilePhoto).mockResolvedValue(`${me}/new.jpg`);
  await show(jest.fn().mockResolvedValue(picked));
  await fireEvent(await screen.findByLabelText('내 프로필 사진'), 'error', { nativeEvent: { error: 'unknown image format' } });
  expect(await screen.findByText('저장된 사진이 깨졌어요. 사진을 다시 골라 주세요.')).toBeTruthy();
  expect(screen.queryByLabelText('내 프로필 사진')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '앨범에서 사진 고르기' }));
  expect((await screen.findByLabelText('내 프로필 사진')).props.source).toEqual({ uri: `https://signed/${me}/new.jpg` });
  expect(screen.queryByText(/저장된 사진이 깨졌어요/)).toBeNull();
});

test('a photo link that cannot be made says so, and a profile that cannot be read can be retried', async () => {
  jest.mocked(getMyProfile).mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValue(stored({ avatar_path: `${me}/a.jpg` }));
  await show();
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(await screen.findByText('사진을 불러오지 못했어요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '사진 지우기' })).toBeTruthy();
});

test('without a household in use the role says so', async () => {
  jest.mocked(useHousehold).mockReturnValue({ selected: null } as never);
  await show();
  expect(await screen.findByText('역할: 사용 중인 가족 공간이 없어요.')).toBeTruthy();
  expect(useHouseholdMembers).not.toHaveBeenCalled();
});

const kakaoUrl = 'https://k.kakaocdn.net/dn/me.jpg';
const logins = (...providers: ('kakao' | 'google' | 'naver')[]) => [{ provider: 'email', identity_data: {} }, ...providers.map((provider) => ({
  provider: provider === 'naver' ? 'custom:naver' : provider,
  identity_data: provider === 'kakao' ? { avatar_url: 'http://k.kakaocdn.net/dn/me.jpg' } : { picture: `https://${provider}.example/me.jpg` },
}))] as never;
const radio = (name: string) => screen.getByRole('radio', { name });
const checkedRadios = () => screen.getAllByRole('radio').filter((item) => item.props.accessibilityState?.checked).map((item) => item.props.accessibilityLabel);

test('S18-K offers the avatar and each social picture; choosing one copies it and shows it at once', async () => {
  jest.mocked(getMyLook).mockResolvedValue({ face: 'avatar', origin: null });
  jest.mocked(listIdentities).mockResolvedValue(logins('kakao', 'google'));
  await show();
  expect(await screen.findByRole('header', { name: '가족에게 보일 모습' })).toBeTruthy();
  await waitFor(() => expect(screen.getAllByRole('radio').map((item) => item.props.accessibilityLabel))
    .toEqual(['집모리 아바타', 'Google 프로필 사진', '카카오 프로필 사진']));
  expect(checkedRadios()).toEqual(['집모리 아바타']);
  expect(screen.getByText('Google·카카오 프로필 사진은 고를 때 집모리로 복사해 와요. 사진은 한 장이라 올린 사진이 있으면 바뀌어요.')).toBeTruthy();
  // S22-G-B: where the look shows is not listed any more; that the photo stays mine with the avatar is.
  expect(screen.getByText('가족에게 이 모습으로 보여요. 아바타를 고르면 프로필 사진은 나만 봐요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /다시 가져오기/ })).toBeNull();

  jest.mocked(importSocialPhoto).mockImplementationOnce(async () => {
    jest.mocked(getMyProfile).mockResolvedValue(stored({ avatar_path: `${me}/k.jpg` }));
    jest.mocked(getMyLook).mockResolvedValue({ face: 'photo', origin: 'kakao' });
    return `${me}/k.jpg`;
  });
  await fireEvent.press(radio('카카오 프로필 사진'));
  expect(await screen.findByText('이제 가족에게 카카오 프로필 사진으로 보여요.')).toBeTruthy();
  expect(importSocialPhoto).toHaveBeenCalledWith(me, expect.objectContaining({ provider: 'kakao', url: kakaoUrl }));
  expect(setMyFace).not.toHaveBeenCalled();
  expect(reloadNames).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(checkedRadios()).toEqual(['카카오 프로필 사진']));
  expect(screen.getByText('지금 사진: 카카오 프로필 사진')).toBeTruthy();

  // After the picture changed at Kakao: copied again, still shown.
  jest.mocked(importSocialPhoto).mockResolvedValueOnce(`${me}/k2.jpg`);
  await fireEvent.press(screen.getByRole('button', { name: '카카오 프로필 사진 다시 가져오기' }));
  expect(await screen.findByText('카카오 프로필 사진을 다시 가져왔어요.')).toBeTruthy();
  expect(importSocialPhoto).toHaveBeenCalledTimes(2);

  jest.mocked(importSocialPhoto).mockRejectedValueOnce({ code: '22023', message: 'SOCIAL_PHOTO_UNREADABLE' });
  await fireEvent.press(radio('Google 프로필 사진'));
  expect(await screen.findByText('프로필 사진을 가져오지 못했어요. 잠시 후 다시 시도하거나 앨범에서 골라 주세요.')).toBeTruthy();
  expect(importSocialPhoto).toHaveBeenLastCalledWith(me, expect.objectContaining({ provider: 'google' }));
  expect(reloadNames).toHaveBeenCalledTimes(2);
  expect(checkedRadios()).toEqual(['카카오 프로필 사진']);
});

test('S18-K switching back and forth keeps the copy: the avatar, then Kakao again without copying it', async () => {
  jest.mocked(getMyProfile).mockResolvedValue(stored({ avatar_path: `${me}/k.jpg` }));
  jest.mocked(getMyLook).mockResolvedValue({ face: 'photo', origin: 'kakao' });
  jest.mocked(listIdentities).mockResolvedValue(logins('kakao'));
  jest.mocked(setMyFace).mockImplementation(async (face) => {
    jest.mocked(getMyLook).mockResolvedValue({ face, origin: 'kakao' });
    return face;
  });
  await show();
  await waitFor(() => expect(checkedRadios()).toEqual(['카카오 프로필 사진']));
  expect(screen.getAllByRole('radio')).toHaveLength(2);
  await fireEvent.press(radio('집모리 아바타'));
  expect(await screen.findByText('이제 가족에게 집모리 아바타로 보여요.')).toBeTruthy();
  expect(setMyFace).toHaveBeenLastCalledWith('avatar');
  await waitFor(() => expect(checkedRadios()).toEqual(['집모리 아바타']));
  expect(screen.queryByRole('button', { name: /다시 가져오기/ })).toBeNull();
  await fireEvent.press(radio('집모리 아바타'));
  expect(setMyFace).toHaveBeenCalledTimes(1);

  await fireEvent.press(radio('카카오 프로필 사진'));
  expect(await screen.findByText('이제 가족에게 카카오 프로필 사진으로 보여요.')).toBeTruthy();
  expect(setMyFace).toHaveBeenLastCalledWith('photo');
  expect(importSocialPhoto).not.toHaveBeenCalled();
  expect(reloadNames).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(checkedRadios()).toEqual(['카카오 프로필 사진']));

  jest.mocked(setMyFace).mockRejectedValueOnce({ code: '22023', message: 'PHOTO_REQUIRED' });
  await fireEvent.press(radio('집모리 아바타'));
  expect(await screen.findByText('먼저 프로필 사진을 정해 주세요.')).toBeTruthy();
});

test('S18-K an uploaded photo is a choice of its own, and choosing it again needs no copy', async () => {
  jest.mocked(getMyProfile).mockResolvedValue(stored({ avatar_path: `${me}/a.jpg` }));
  jest.mocked(getMyLook).mockResolvedValue({ face: 'avatar', origin: 'upload' });
  jest.mocked(listIdentities).mockResolvedValue(logins('kakao'));
  jest.mocked(setMyFace).mockImplementation(async (face) => face);
  await show();
  await waitFor(() => expect(screen.getAllByRole('radio').map((item) => item.props.accessibilityLabel))
    .toEqual(['집모리 아바타', '카카오 프로필 사진', '내가 올린 사진']));
  expect(screen.getByText('지금 사진: 내가 올린 사진')).toBeTruthy();
  await fireEvent.press(radio('내가 올린 사진'));
  expect(await screen.findByText('이제 가족에게 내가 올린 사진으로 보여요.')).toBeTruthy();
  expect(setMyFace).toHaveBeenCalledWith('photo');
  expect(importSocialPhoto).not.toHaveBeenCalled();
});

test('S18-K a photo of unknown source, or from a login no longer linked, stays a choice under its name', async () => {
  jest.mocked(getMyProfile).mockResolvedValue(stored({ avatar_path: `${me}/a.jpg` }));
  jest.mocked(getMyLook).mockResolvedValue({ face: 'photo', origin: null });
  const first = await show();
  await waitFor(() => expect(checkedRadios()).toEqual(['지금 프로필 사진']));
  expect(screen.getAllByRole('radio')).toHaveLength(2);
  expect(screen.queryByText(/집모리로 복사해 와요/)).toBeNull();
  await first.view.unmount();

  jest.mocked(getMyLook).mockResolvedValue({ face: 'photo', origin: 'naver' });
  jest.mocked(listIdentities).mockResolvedValue(logins('kakao'));
  await show();
  await waitFor(() => expect(checkedRadios()).toEqual(['네이버 프로필 사진']));
  expect(screen.getAllByRole('radio').map((item) => item.props.accessibilityLabel)).toEqual(['집모리 아바타', '카카오 프로필 사진', '네이버 프로필 사진']);
  expect(screen.queryByRole('button', { name: /다시 가져오기/ })).toBeNull();
});

test('S18-J without the choice on the server, or without a social picture, the screen stays as before', async () => {
  jest.mocked(listIdentities).mockRejectedValue(new Error('Network request failed'));
  await show();
  expect(await screen.findByText('아직 프로필 사진이 없어요.')).toBeTruthy();
  await waitFor(() => expect(getMyLook).toHaveBeenCalledWith(me));
  expect(screen.queryByRole('header', { name: '가족에게 보일 모습' })).toBeNull();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByText(/지금 사진:/)).toBeNull();
});
