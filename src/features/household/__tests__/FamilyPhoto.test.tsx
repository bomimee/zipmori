import type { Session } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppState } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import type { PickResult } from '@/features/photos/pickPhoto';
import { FamilyScreen } from '../FamilyScreen';
import { HouseholdProvider } from '../HouseholdProvider';
import { readHouseholdSelection } from '../selectionStorage';
import { createHousehold, createHouseholdRequestId, listHouseholdMembers, listHouseholds, type HouseholdMember } from '../household';
import { changeHouseholdPhoto, householdPhotoUrl, removeHouseholdPhoto } from '../householdPhoto';

// S19-E COM002_GroupImage on the real native UI components.
jest.setTimeout(30_000);

jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../household', () => ({
  ...jest.requireActual('../household'),
  createHousehold: jest.fn(), createHouseholdRequestId: jest.fn(), listHouseholds: jest.fn(), listHouseholdMembers: jest.fn(),
}));
jest.mock('../householdPhoto', () => ({
  ...jest.requireActual('../householdPhoto'),
  changeHouseholdPhoto: jest.fn(), removeHouseholdPhoto: jest.fn(), householdPhotoUrl: jest.fn(),
}));
jest.mock('../selectionStorage', () => ({ readHouseholdSelection: jest.fn(), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));

const owner = '11111111-1111-4111-8111-111111111111';
const member = '22222222-2222-4222-8222-222222222222';
const home = { id: '33333333-3333-4333-8333-333333333333', name: '우리 가족', version: 1, photo_path: null as string | null };
const created = '55555555-5555-4555-8555-555555555555';
const members: HouseholdMember[] = [
  { household_id: home.id, user_id: owner, role: 'ADMIN', joined_at: '2026-11-19T00:00:00Z' },
  { household_id: home.id, user_id: member, role: 'MEMBER', joined_at: '2026-11-19T00:01:00Z' },
];
const cover = { uri: 'file:///cover.jpg', mimeType: 'image/jpeg', fileSize: 4096 };
const picked = (photo = cover): PickResult => ({ kind: 'picked', photo });

async function openScreen(choosePhoto: jest.Mock, mode: 'manage' | 'entry' = 'manage') {
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <HouseholdProvider><FamilyScreen mode={mode} choosePhoto={choosePhoto} /></HouseholdProvider>
  </SafeAreaProvider>);
}

const signIn = (user: string) => jest.mocked(useAuth).mockReturnValue({ configured: true, loading: false, session: { user: { id: user } } as Session, refresh: jest.fn() });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }));
  signIn(owner);
  jest.mocked(createHouseholdRequestId).mockReturnValue('44444444-4444-4444-8444-444444444444');
  jest.mocked(listHouseholds).mockResolvedValue([home]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(home.id);
  jest.mocked(listHouseholdMembers).mockResolvedValue(members);
  jest.mocked(createHousehold).mockResolvedValue({ household_id: created, version: 1 });
  jest.mocked(changeHouseholdPhoto).mockResolvedValue(`${created}/x.jpg`);
  jest.mocked(removeHouseholdPhoto).mockResolvedValue(undefined);
  jest.mocked(householdPhotoUrl).mockImplementation(async (path) => (path ? `https://signed/${path}` : null));
});
afterEach(() => { jest.restoreAllMocks(); });

test('COM-002: a photo chosen with the name is uploaded to the new household once it exists', async () => {
  jest.mocked(listHouseholds).mockResolvedValue([]);
  const choose = jest.fn().mockResolvedValue(picked());
  await openScreen(choose, 'entry');
  expect(await screen.findByText('대표 사진(선택) · JPG·PNG·WEBP, 10MB까지')).toBeTruthy();
  expect(screen.queryByLabelText('고른 대표 사진')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '앨범에서 사진 고르기' }));
  expect(await screen.findByLabelText('고른 대표 사진')).toBeTruthy();
  expect(choose).toHaveBeenCalledWith('library');
  expect(changeHouseholdPhoto).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '앨범에서 다른 사진 고르기' })).toBeEnabled();

  await fireEvent.changeText(screen.getByLabelText('이름'), ' 새 가족 ');
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 만들기' }));
  expect(await screen.findByText('가족 공간을 만들고 대표 사진도 올렸어요.')).toBeTruthy();
  expect(createHousehold).toHaveBeenCalledWith('새 가족', '44444444-4444-4444-8444-444444444444');
  expect(changeHouseholdPhoto).toHaveBeenCalledWith(created, cover);
  expect(jest.mocked(changeHouseholdPhoto).mock.invocationCallOrder[0]).toBeGreaterThan(jest.mocked(createHousehold).mock.invocationCallOrder[0]);
  await waitFor(() => expect(screen.queryByLabelText('고른 대표 사진')).toBeNull());
});

test('COM-002: the household is made even when its photo fails, and the reason says where to retry', async () => {
  jest.mocked(listHouseholds).mockResolvedValue([]);
  jest.mocked(changeHouseholdPhoto).mockRejectedValueOnce({ code: '22023', message: 'PHOTO_UNREADABLE' });
  await openScreen(jest.fn().mockResolvedValue(picked()), 'entry');
  await fireEvent.press(await screen.findByRole('button', { name: '앨범에서 사진 고르기' }));
  await screen.findByLabelText('고른 대표 사진');
  await fireEvent.changeText(screen.getByLabelText('이름'), '새 가족');
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 만들기' }));
  expect(await screen.findByText('가족 공간을 만들었어요.')).toBeTruthy();
  expect(screen.getByRole('alert')).toHaveTextContent(
    '대표 사진은 올리지 못했어요. 고른 사진을 읽지 못했어요. 다른 사진을 골라 주세요. 가족 탭의 관리에서 다시 올릴 수 있어요.');
  expect(createHousehold).toHaveBeenCalledTimes(1);
});

test('COM-002: a wrong type, a refused camera or a cancel keeps no photo; a chosen one can be taken out', async () => {
  jest.mocked(listHouseholds).mockResolvedValue([]);
  const choose = jest.fn()
    .mockResolvedValueOnce(picked({ uri: 'file:///cover.heic', mimeType: 'image/heic', fileSize: 10 }))
    .mockResolvedValueOnce({ kind: 'denied' })
    .mockResolvedValueOnce({ kind: 'canceled' })
    .mockResolvedValueOnce(picked());
  await openScreen(choose, 'entry');
  await fireEvent.press(await screen.findByRole('button', { name: '앨범에서 사진 고르기' }));
  expect(await screen.findByText('JPG·PNG·WEBP 사진만 올릴 수 있어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '사진 찍기' }));
  expect(await screen.findByText('카메라 권한이 없어요. 기기 설정에서 집모리의 카메라 접근을 허용해 주세요.')).toBeTruthy();
  expect(choose).toHaveBeenLastCalledWith('camera');
  await fireEvent.press(screen.getByRole('button', { name: '앨범에서 사진 고르기' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.queryByLabelText('고른 대표 사진')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '앨범에서 사진 고르기' }));
  await screen.findByLabelText('고른 대표 사진');
  await fireEvent.press(screen.getByRole('button', { name: '고른 사진 빼기' }));
  expect(screen.queryByLabelText('고른 대표 사진')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('이름'), '새 가족');
  await fireEvent.press(screen.getByRole('button', { name: '가족 공간 만들기' }));
  expect(await screen.findByText('가족 공간을 만들었어요.')).toBeTruthy();
  expect(changeHouseholdPhoto).not.toHaveBeenCalled();
});

test('the admin replaces and removes the photo of the selected household and the list is read again', async () => {
  jest.mocked(listHouseholds).mockResolvedValueOnce([home]).mockResolvedValue([{ ...home, photo_path: `${home.id}/new.jpg` }]);
  const choose = jest.fn().mockResolvedValue(picked());
  await openScreen(choose);
  expect(await screen.findByText('아직 대표 사진이 없어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '대표 사진 지우기' })).toBeNull();

  await fireEvent.press(await screen.findByRole('button', { name: '앨범에서 대표 사진 고르기' }));
  expect(await screen.findByText('대표 사진을 바꿨어요.')).toBeTruthy();
  expect(changeHouseholdPhoto).toHaveBeenCalledWith(home.id, cover);
  await waitFor(() => expect(screen.queryByText('아직 대표 사진이 없어요.')).toBeNull());
  expect(await screen.findByLabelText('우리 가족 대표 사진')).toHaveProp('source', { uri: `https://signed/${home.id}/new.jpg` });
  expect(householdPhotoUrl).toHaveBeenCalledWith(`${home.id}/new.jpg`);

  await fireEvent.press(await screen.findByRole('button', { name: '대표 사진 지우기' }));
  expect(await screen.findByText('대표 사진을 지웠어요.')).toBeTruthy();
  expect(removeHouseholdPhoto).toHaveBeenCalledWith(home.id);
});

test('a refused change shows that only the admin changes it; a member only sees the photo', async () => {
  jest.mocked(changeHouseholdPhoto).mockRejectedValueOnce({ code: '42501', message: 'FORBIDDEN' });
  await openScreen(jest.fn().mockResolvedValue(picked()));
  await fireEvent.press(await screen.findByRole('button', { name: '대표 사진 찍기' }));
  expect(await screen.findByText('가족 공간 사진은 관리자만 바꿀 수 있어요. 가족 정보를 새로 확인해 주세요.')).toBeTruthy();
  screen.unmount();

  signIn(member);
  await openScreen(jest.fn());
  expect(await screen.findByText('22222222 · 구성원 · 나')).toBeTruthy();
  expect(screen.getByText('아직 대표 사진이 없어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '앨범에서 대표 사진 고르기' })).toBeNull();
  expect(screen.queryByRole('button', { name: '대표 사진 찍기' })).toBeNull();
});
