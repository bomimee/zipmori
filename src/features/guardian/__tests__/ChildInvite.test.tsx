import type { Session } from '@supabase/supabase-js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppState } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { FamilyScreen } from '@/features/household/FamilyScreen';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { readHouseholdSelection } from '@/features/household/selectionStorage';
import { issueHouseholdInvite, listHouseholdMembers, listHouseholds, type HouseholdMember } from '@/features/household/household';
import { guardianAgreementLabel, guardianConsentNotice, issueChildInvite } from '../guardian';

// S18-L: an admin reads the consent, agrees, and makes a 아이 초대 from the family screen.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  createHouseholdRequestId: jest.fn(() => 'request'), listHouseholds: jest.fn(), listHouseholdMembers: jest.fn(), issueHouseholdInvite: jest.fn(),
}));
jest.mock('../guardian', () => ({ ...jest.requireActual('../guardian'), issueChildInvite: jest.fn() }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn(), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));

const owner = '11111111-1111-4111-8111-111111111111';
const member = '22222222-2222-4222-8222-222222222222';
const home = { id: '33333333-3333-4333-8333-333333333333', name: '우리 가족', version: 1 };
const rows = (adminId: string): HouseholdMember[] => [
  { household_id: home.id, user_id: owner, role: adminId === owner ? 'ADMIN' : 'MEMBER', joined_at: '2026-11-19T00:00:00Z' },
  { household_id: home.id, user_id: member, role: adminId === member ? 'ADMIN' : 'MEMBER', joined_at: '2026-11-19T00:01:00Z' },
];
const later = () => new Date(Date.now() + 72 * 3600_000).toISOString();

async function openScreen(me = owner) {
  jest.mocked(useAuth).mockReturnValue({ configured: true, loading: false, session: { user: { id: me } } as Session, refresh: jest.fn() });
  await render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}><HouseholdProvider><FamilyScreen /></HouseholdProvider></SafeAreaProvider>);
  await screen.findByRole('header', { name: '우리 가족 관리' });
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(() => ({ remove: jest.fn() }));
  jest.mocked(listHouseholds).mockResolvedValue([home]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(home.id);
  jest.mocked(listHouseholdMembers).mockResolvedValue(rows(owner));
});
afterEach(() => { jest.restoreAllMocks(); });

test('the 아이 초대 is made only after the guardian checks the consent, and says what it is', async () => {
  jest.mocked(issueChildInvite).mockResolvedValue({ household_id: home.id, invite_id: 'child', token: 'b'.repeat(64), code: 'CHLD2345', expires_at: later() });
  await openScreen();
  await fireEvent.press(await screen.findByRole('button', { name: '아이 초대 만들기 (만 14세 미만)' }));
  expect(screen.getByText(guardianConsentNotice.title)).toBeTruthy();
  expect(screen.getByText(guardianConsentNotice.refusal)).toBeTruthy();
  expect(screen.getByText(/만들면 지금 열려 있는 초대는 더 이상 쓸 수 없어요/)).toBeTruthy();
  await press('동의하고 아이 초대 만들기');
  expect(await screen.findByText('법정대리인 동의에 체크해 주세요.')).toBeTruthy();
  expect(issueChildInvite).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('checkbox', { name: guardianAgreementLabel }));
  expect(screen.getByRole('checkbox', { name: guardianAgreementLabel })).toBeChecked();
  await press('동의하고 아이 초대 만들기');
  expect(await screen.findByText('아이 초대를 만들었어요. 아이에게 링크를 공유하거나 코드를 알려 주세요.')).toBeTruthy();
  expect(issueChildInvite).toHaveBeenCalledWith(home.id);
  expect(screen.getByText('아이 초대예요. 만 14세 미만이라고 답한 아이만 쓸 수 있고, 쓰면 보호자 동의가 함께 기록돼요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '초대 코드 복사' })).toBeEnabled();
  expect(screen.queryByText(guardianConsentNotice.title)).toBeNull();

  // An ordinary invite afterwards replaces it and is not labelled as one.
  jest.mocked(issueHouseholdInvite).mockResolvedValue({ household_id: home.id, invite_id: 'plain', token: 'a'.repeat(64), code: 'ABCD2345', expires_at: later() });
  await press('초대 발급');
  await waitFor(() => expect(screen.queryByText(/아이 초대예요/)).toBeNull());
});

test('a refusal is explained and the consent stays open; it can be put away', async () => {
  jest.mocked(issueChildInvite).mockRejectedValueOnce({ code: 'PT403', message: 'GUARDIAN_AGE_REQUIRED' });
  await openScreen();
  await fireEvent.press(await screen.findByRole('button', { name: '아이 초대 만들기 (만 14세 미만)' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: guardianAgreementLabel }));
  await press('동의하고 아이 초대 만들기');
  expect(await screen.findByText('만 14세 이상인 관리자만 아이 초대를 만들 수 있어요.')).toBeTruthy();
  expect(screen.getByText(guardianConsentNotice.title)).toBeTruthy();
  await press('아이 초대 그만두기');
  expect(screen.queryByText(guardianConsentNotice.title)).toBeNull();
  expect(screen.getByRole('button', { name: '아이 초대 만들기 (만 14세 미만)' })).toBeTruthy();
});

test('a member who is not the admin cannot make one', async () => {
  jest.mocked(listHouseholdMembers).mockResolvedValue(rows(member));
  await openScreen();
  await screen.findByText('11111111 · 구성원 · 나');
  expect(screen.getByRole('button', { name: '아이 초대 만들기 (만 14세 미만)' })).toBeDisabled();
});
