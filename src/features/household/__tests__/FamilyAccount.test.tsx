import type { Session } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppState } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { leaveHousehold, listMemberProfiles, profilePhotoUrl } from '@/features/profile/profile';
import { FamilyScreen } from '../FamilyScreen';
import { HouseholdProvider } from '../HouseholdProvider';
import { MemberNamesProvider } from '../MemberNames';
import { readHouseholdSelection } from '../selectionStorage';
import { createHouseholdRequestId, listHouseholdMembers, listHouseholds, type HouseholdMember } from '../household';

// S18: nicknames, the account entry and leaving a household (D-08) on FAM-002, with the real providers and UI.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/profile/profile', () => ({
  ...jest.requireActual('@/features/profile/profile'), leaveHousehold: jest.fn(), listMemberProfiles: jest.fn(), profilePhotoUrl: jest.fn(),
}));
jest.mock('../household', () => ({
  ...jest.requireActual('../household'), createHouseholdRequestId: jest.fn(), listHouseholds: jest.fn(), listHouseholdMembers: jest.fn(),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('../selectionStorage', () => ({ readHouseholdSelection: jest.fn(), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));

const owner = '11111111-1111-4111-8111-111111111111';
const member = '22222222-2222-4222-8222-222222222222';
const home = { id: '33333333-3333-4333-8333-333333333333', name: '우리 가족', version: 1 };
const other = { id: '55555555-5555-4555-8555-555555555555', name: '부모님 댁', version: 1 };
const both: HouseholdMember[] = [
  { household_id: home.id, user_id: owner, role: 'ADMIN', joined_at: '2026-11-19T00:00:00Z' },
  { household_id: home.id, user_id: member, role: 'MEMBER', joined_at: '2026-11-19T00:01:00Z' },
];
let requests = 0;

function signedIn(userId: string) {
  jest.mocked(useAuth).mockReturnValue({ configured: true, loading: false, session: { user: { id: userId } } as Session, refresh: jest.fn() });
}

async function openScreen(props: Parameters<typeof FamilyScreen>[0] = {}) {
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    <HouseholdProvider><MemberNamesProvider><FamilyScreen {...props} /></MemberNamesProvider></HouseholdProvider>
  </SafeAreaProvider>);
  await screen.findByRole('header', { name: '우리 가족 관리' });
}
const press = async (name: string) => fireEvent.press(await screen.findByRole('button', { name }));

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  signedIn(owner);
  requests = 0;
  jest.mocked(createHouseholdRequestId).mockImplementation(() => `request-${++requests}`);
  jest.mocked(listHouseholds).mockResolvedValue([home]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(home.id);
  jest.mocked(listHouseholdMembers).mockResolvedValue(both);
  jest.mocked(listMemberProfiles).mockResolvedValue([
    { user_id: owner, display_name: '엄마', avatar_path: null }, { user_id: member, display_name: '아빠', avatar_path: null },
  ]);
});
afterEach(() => { jest.restoreAllMocks(); });

test('FAM-002 names members by nickname and opens my profile and account settings', async () => {
  const onOpenProfile = jest.fn();
  const onOpenSettings = jest.fn();
  await openScreen({ onOpenProfile, onOpenSettings });
  expect(await screen.findByText('엄마 · 관리자 · 나')).toBeTruthy();
  expect(screen.getByText('아빠 · 구성원')).toBeTruthy();
  expect(screen.getByRole('button', { name: '아빠에게 관리자 이전' })).toBeTruthy();
  expect(listMemberProfiles).toHaveBeenCalledWith(home.id);
  await press('내 프로필');
  await press('계정 설정');
  expect(onOpenProfile).toHaveBeenCalledTimes(1);
  expect(onOpenSettings).toHaveBeenCalledTimes(1);
});

test('FAM-001 shows the member count, current photos and join dates, and opens a member\'s activity', async () => {
  jest.mocked(listMemberProfiles).mockResolvedValue([
    { user_id: owner, display_name: '엄마', avatar_path: `${owner}/photo.jpg` }, { user_id: member, display_name: '아빠', avatar_path: null },
  ]);
  jest.mocked(profilePhotoUrl).mockResolvedValue('https://example.test/signed/owner.jpg');
  const onOpenMemberActivity = jest.fn();
  await openScreen({ onOpenMemberActivity });
  expect(await screen.findByRole('header', { name: '구성원 2명' })).toBeTruthy();
  expect(await screen.findByLabelText('엄마 프로필 사진')).toHaveProp('source', { uri: 'https://example.test/signed/owner.jpg' });
  expect(profilePhotoUrl).toHaveBeenCalledWith(`${owner}/photo.jpg`);
  expect(profilePhotoUrl).toHaveBeenCalledTimes(1);
  expect(screen.queryByLabelText('아빠 프로필 사진')).toBeNull();
  // Joined 00:00 and 00:01 UTC on 19 November: the household (KST) date.
  expect(screen.getAllByText('2026-11-19 가입')).toHaveLength(2);
  await press('내 활동 보기');
  await press('아빠님 활동 보기');
  expect(onOpenMemberActivity.mock.calls).toEqual([[owner], [member]]);
});

test('without nicknames, or when they cannot be read, members keep their short labels and there is no account card', async () => {
  jest.mocked(listMemberProfiles).mockRejectedValue(new Error('Network request failed'));
  await openScreen();
  expect(await screen.findByText('11111111 · 관리자 · 나')).toBeTruthy();
  expect(screen.getByText('22222222 · 구성원')).toBeTruthy();
  expect(screen.queryByRole('header', { name: '내 계정' })).toBeNull();
});

test('an admin with other members must hand over the admin role before leaving', async () => {
  await openScreen();
  await press('이 가족 공간에서 나가기');
  expect(screen.getByText('관리자는 다른 구성원에게 관리자를 먼저 넘겨야 나갈 수 있어요. 위에서 관리자를 이전해 주세요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '나가기' })).toBeNull();
  await press('취소');
  expect(screen.getByRole('button', { name: '이 가족 공간에서 나가기' })).toBeTruthy();
  expect(leaveHousehold).not.toHaveBeenCalled();
});

test('a member leaves after confirming; a retry after a lost reply reuses the same request', async () => {
  signedIn(member);
  jest.mocked(leaveHousehold).mockRejectedValueOnce(new Error('Network request failed'))
    .mockResolvedValueOnce({ household_id: home.id, left: true, closed: false });
  await openScreen();
  await press('이 가족 공간에서 나가기');
  expect(screen.getByText(/맡고 있던 끝나지 않은 할 일은 담당에서 빠지고, 끝낸 기록은 남아요/)).toBeTruthy();
  await press('나가기');
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();

  jest.mocked(listHouseholds).mockResolvedValue([other]);
  await press('나가기');
  expect(await screen.findByText('가족 공간에서 나왔어요.')).toBeTruthy();
  expect(jest.mocked(leaveHousehold).mock.calls).toEqual([[home.id, 'request-1'], [home.id, 'request-1']]);
  // The household list is read again, so another household (or the empty state) takes its place.
  expect(await screen.findByRole('header', { name: '부모님 댁 관리' })).toBeTruthy();
  expect(screen.queryByRole('header', { name: '우리 가족 관리' })).toBeNull();
});

test('the last member closes the household by leaving, after a warning that its records go with it', async () => {
  jest.mocked(listHouseholdMembers).mockResolvedValue([both[0]]);
  jest.mocked(leaveHousehold).mockResolvedValue({ household_id: home.id, left: true, closed: true });
  await openScreen();
  await press('이 가족 공간에서 나가기');
  expect(screen.getByText('혼자 남은 가족 공간이에요. 나가면 이 가족 공간이 닫히고 물건·할 일·기록을 다시 볼 수 없어요.')).toBeTruthy();
  jest.mocked(listHouseholds).mockResolvedValue([]);
  await press('나가기');
  expect(await screen.findByText('가족 공간을 닫고 나왔어요.')).toBeTruthy();
  expect(await screen.findByText('새 가족 공간을 만들거나 관리자가 보낸 초대로 참여해 주세요.')).toBeTruthy();
});

test('a server refusal (roles changed elsewhere) explains what to do and a new confirmation gets a new request', async () => {
  signedIn(member);
  jest.mocked(leaveHousehold).mockRejectedValue({ code: '22023', message: 'TRANSFER_ADMIN_FIRST' });
  await openScreen();
  await press('이 가족 공간에서 나가기');
  await press('나가기');
  expect(await screen.findByText('다른 구성원이 있으면 관리자를 먼저 넘겨야 나갈 수 있어요.')).toBeTruthy();
  await press('취소');
  await press('이 가족 공간에서 나가기');
  await press('나가기');
  await waitFor(() => expect(leaveHousehold).toHaveBeenCalledTimes(2));
  expect(jest.mocked(leaveHousehold).mock.calls.map(([, request]) => request)).toEqual(['request-1', 'request-2']);
});
