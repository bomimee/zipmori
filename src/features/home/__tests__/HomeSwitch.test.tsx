import { useEffect, type PropsWithChildren } from 'react';
import { AppState, Text } from 'react-native';
import { Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor, within } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Home from '../../../../app/(tabs)';
import { useAuth } from '@/features/auth/AuthProvider';
import { listHouseholdMembers, listHouseholds, type HouseholdMember } from '@/features/household/household';
import { HouseholdProvider, useHousehold } from '@/features/household/HouseholdProvider';
import { readHouseholdSelection, writeHouseholdSelection } from '@/features/household/selectionStorage';
import { countUnreadNotifications } from '@/features/notifications/notifications';
import { getHomeSummary } from '../home';

// The real screen, provider and sheet; what the home shows of a space is its own tests' business, so here only whose it is.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholds: jest.fn(), listHouseholdMembers: jest.fn() }));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn(), writeHouseholdSelection: jest.fn() }));
jest.mock('@/features/notifications/notifications', () => ({ ...jest.requireActual('@/features/notifications/notifications'), countUnreadNotifications: jest.fn() }));
jest.mock('../home', () => ({ ...jest.requireActual('../home'), getHomeSummary: jest.fn() }));
jest.mock('../HomeDashboard', () => {
  const { Text: Shown } = jest.requireActual('react-native');
  return { HomeDashboard: ({ householdId }: { householdId: string }) => <Shown>{`홈: ${householdId}`}</Shown> };
});

const mine = { id: 'mine', name: '우리 신혼집', version: 1 };
const parents = { id: 'parents', name: '친정', version: 1 };
const member = (household: string, user: string): HouseholdMember => ({ household_id: household, user_id: user, role: 'MEMBER', joined_at: '2026-01-01T00:00:00Z' });
let refreshAgain: () => void = () => undefined;
function Refresher() {
  const { refresh } = useHousehold();
  useEffect(() => { refreshAgain = () => { void refresh(); }; }, [refresh]);
  return null;
}
const wrapper = ({ children }: PropsWithChildren) => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
  <HouseholdProvider><Refresher />{children}</HouseholdProvider>
</SafeAreaProvider>;
const stub = (text: string) => function Stub() { return <Text>{text}</Text>; };
const show = () => renderRouter({
  _layout: () => <Stack screenOptions={{ headerShown: false }} />, index: Home, family: stub('가족 탭'), 'settings/profile': stub('내 프로필 화면'),
}, { initialUrl: '/', wrapper });
const button = (name: string) => screen.getByRole('button', { name });
const spaces = () => within(screen.getByLabelText('가족 공간'));
const open = async (name: string) => {
  await fireEvent.press(await screen.findByRole('button', { name: `${name}, 가족 공간 바꾸기` }));
  expect(screen.getByRole('header', { name: '어느 집을 볼까요?' })).toBeTruthy();
};
const closed = () => expect(screen.queryByRole('header', { name: '어느 집을 볼까요?' })).toBeNull();

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(useAuth).mockReturnValue({ configured: true, loading: false, session: { user: { id: 'me' } }, refresh: jest.fn() } as never);
  jest.mocked(listHouseholds).mockResolvedValue([mine, parents]);
  jest.mocked(listHouseholdMembers).mockResolvedValue([]);
  jest.mocked(readHouseholdSelection).mockResolvedValue('mine');
  jest.mocked(writeHouseholdSelection).mockResolvedValue(undefined);
  jest.mocked(getHomeSummary).mockImplementation(async (id) => ({ today_task_count: id === 'mine' ? 2 : 3, overdue_task_count: 0, replace_count: 0, expiry_count: 0 }));
  jest.mocked(countUnreadNotifications).mockImplementation(async (id) => (id === 'mine' ? 0 : 1));
});
afterEach(() => { jest.restoreAllMocks(); });

test('S24-G the space\'s name on the home offers my other spaces with what waits there; choosing one shows its home and is remembered', async () => {
  await show();
  expect(await screen.findByText('홈: mine')).toBeTruthy();
  await open('우리 신혼집');
  // Read for each space on its own, and the one in use is marked.
  expect(await spaces().findByRole('radio', { name: '우리 신혼집, 오늘 집안일 2개', checked: true })).toBeTruthy();
  const other = await spaces().findByRole('radio', { name: '친정, 오늘 집안일 3개 · 새 알림 1개', checked: false });
  expect(screen.getAllByText('보는 중')).toHaveLength(1);
  // Names that differ need no more to be told apart.
  expect(listHouseholdMembers).not.toHaveBeenCalled();

  await fireEvent.press(other);
  closed();
  expect(screen.getByText('홈: parents')).toBeTruthy();
  expect(screen.queryByText('홈: mine')).toBeNull();
  await waitFor(() => expect(writeHouseholdSelection).toHaveBeenLastCalledWith('me', 'parents'));
  await open('친정');
  expect(await spaces().findByRole('radio', { name: /^친정, /, checked: true })).toBeTruthy();
});

test('S24-G the sheet goes away without a change by its button, the press beside it, the back button, or the space in use', async () => {
  await show();
  const ways: (() => Promise<unknown>)[] = [
    async () => fireEvent.press(button('닫기')),
    async () => fireEvent.press(screen.getByTestId('household-sheet-outside', { includeHiddenElements: true })),
    async () => fireEvent(screen.getByRole('header', { name: '어느 집을 볼까요?' }), 'requestClose'),
    async () => fireEvent.press(await spaces().findByRole('radio', { name: /^우리 신혼집, 오늘/ })),
  ];
  for (const close of ways) {
    await open('우리 신혼집');
    await close();
    closed();
    expect(screen.getByText('홈: mine')).toBeTruthy();
  }
});

test('S24-G my face still leads to my profile, and the sheet to where the spaces are managed', async () => {
  await show();
  await fireEvent.press(await screen.findByRole('button', { name: '내 프로필' }));
  await waitFor(() => expect(screen).toHavePathname('/settings/profile'));
  await screen.unmount();
  await show();
  await open('우리 신혼집');
  await fireEvent.press(button('가족 공간 관리'));
  await waitFor(() => expect(screen).toHavePathname('/family'));
});

test('S24-G with one space there is nothing to change: its name and my face are one button to my profile, as before', async () => {
  jest.mocked(listHouseholds).mockResolvedValue([mine]);
  await show();
  expect(await screen.findByRole('button', { name: '우리 신혼집, 내 프로필' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /가족 공간 바꾸기/ })).toBeNull();
});

test('S24-G two spaces of the same name are told apart by how many are in them', async () => {
  jest.mocked(listHouseholds).mockResolvedValue([{ ...mine, name: '우리집' }, { ...parents, name: '우리집 ' }]);
  jest.mocked(listHouseholdMembers).mockImplementation(async (id) => (id === 'mine' ? ['me', 'he'] : ['mom', 'dad', 'sister', 'me']).map((user) => member(id, user)));
  await show();
  await open('우리집');
  expect(await spaces().findByRole('radio', { name: '우리집, 가족 2명 · 오늘 집안일 2개', checked: true })).toBeTruthy();
  expect(await spaces().findByRole('radio', { name: '우리집 , 가족 4명 · 오늘 집안일 3개 · 새 알림 1개', checked: false })).toBeTruthy();
});

test('S24-G a count that cannot be read is left out and the space can still be chosen; while the spaces are read again none can', async () => {
  jest.mocked(getHomeSummary).mockRejectedValue(new Error('offline'));
  jest.mocked(countUnreadNotifications).mockImplementation(async (id) => { if (id === 'mine') throw new Error('offline'); return 4; });
  await show();
  await open('우리 신혼집');
  expect(await spaces().findByRole('radio', { name: '우리 신혼집' })).toBeTruthy();
  const other = await spaces().findByRole('radio', { name: '친정, 새 알림 4개' });

  let answer: (rows: typeof mine[]) => void = () => undefined;
  jest.mocked(listHouseholds).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  await act(async () => { refreshAgain(); });
  expect(other).toBeDisabled();
  await fireEvent.press(other);
  expect(screen.getByText('홈: mine')).toBeTruthy();
  await act(async () => { answer([mine, parents]); });
  expect(other).toBeEnabled();
  await fireEvent.press(other);
  expect(screen.getByText('홈: parents')).toBeTruthy();
});
