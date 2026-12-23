import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Home from '../../../../app/(tabs)';
import Calendar from '../../../../app/(tabs)/calendar';
import Family from '../../../../app/(tabs)/family';
import DeadlinesRoute from '../../../../app/deadlines';
import NewDeadlineRoute from '../../../../app/deadlines/new';
import EditDeadlineRoute from '../../../../app/deadlines/edit';
import DeadlineDetailRoute from '../../../../app/deadlines/[id]';
import NewTaskRoute from '../../../../app/tasks/new';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { householdToday } from '@/shared/dates';
import { createDeadline, deleteDeadline, getDeadline, listDeadlines, updateDeadline, type Deadline } from '../deadlines';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
  listHouseholdMembers: jest.fn().mockResolvedValue([{ household_id: 'synthetic-home', user_id: 'synthetic-account', role: 'ADMIN', joined_at: '2026-01-01T00:00:00Z' }]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../deadlines', () => ({
  ...jest.requireActual('../deadlines'),
  listDeadlines: jest.fn(), getDeadline: jest.fn(), listDeadlineRenewals: jest.fn(async () => []), listDeadlineTasks: jest.fn(async () => []),
  createDeadline: jest.fn(), updateDeadline: jest.fn(), deleteDeadline: jest.fn(), createDeadlineRequestId: jest.fn(() => 'request'),
}));

const today = householdToday();
// A minimal stand-in for the server: what was saved is what the next read returns.
let stored: Deadline[] = [];
beforeEach(() => {
  stored = [];
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(listDeadlines).mockImplementation(async ({ filters }) => {
    const shown = stored.filter((row) => filters.category === 'ALL' || row.category === filters.category);
    return { rows: shown.map((row) => ({ ...row, sort_key: row.expires_on, total_count: shown.length, due_count: 0 })), next: null };
  });
  jest.mocked(getDeadline).mockImplementation(async (_household, id) => {
    const row = stored.find((entry) => entry.deadline_id === id);
    if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
    return row;
  });
  jest.mocked(createDeadline).mockImplementation(async (input) => {
    stored.push({
      deadline_id: 'd-1', category: input.category!, title: input.title.trim(), expires_on: input.expiresOn, status: 'NORMAL', days_left: 400,
      target_member_id: input.target, assignee_id: input.assignee, repeat_value: input.repeatEnabled ? 1 : null,
      repeat_unit: input.repeatEnabled ? 'YEAR' : null, reminders: input.reminders,
      description: null, visibility: input.visibility, members: input.members, owner_id: 'synthetic-account', can_edit: true, can_share: true,
      reminder_to: input.assignee ?? 'synthetic-account', allowed_assignees: ['synthetic-account'], round: 1, version: 1,
      created_at: '2026-12-11T01:00:00Z', updated_at: '2026-12-11T01:00:00Z',
    });
    return { household_id: input.householdId, deadline_id: 'd-1', version: 1, round: 1, status: 'NORMAL', reminders_scheduled: 3 };
  });
  jest.mocked(updateDeadline).mockImplementation(async (input) => {
    stored = stored.map((row) => (row.deadline_id === input.deadlineId ? { ...row, title: input.title.trim(), version: row.version + 1 } : row));
    return { household_id: input.householdId, deadline_id: input.deadlineId, version: input.expectedVersion + 1, rescheduled: false, tasks_unassigned: 0 };
  });
  jest.mocked(deleteDeadline).mockImplementation(async (input) => {
    stored = stored.filter((row) => row.deadline_id !== input.deadlineId);
    return { household_id: input.householdId, deadline_id: input.deadlineId, version: input.expectedVersion + 1, deleted: true, reminders_cancelled: 3 };
  });
});

function Providers({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <AuthProvider><HouseholdProvider>{children}</HouseholdProvider></AuthProvider>
  </SafeAreaProvider>;
}
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': TabLayout, '(tabs)/index': Home, '(tabs)/calendar': Calendar, '(tabs)/family': Family,
  'deadlines/index': DeadlinesRoute, 'deadlines/new': NewDeadlineRoute, 'deadlines/edit': EditDeadlineRoute, 'deadlines/[id]': DeadlineDetailRoute,
  'tasks/new': NewTaskRoute, 'consumables/index': () => <Text>소모품 목록</Text>,
  start: () => <Text>시작 화면</Text>, households: () => <Text>가족 공간 선택</Text>,
};

test('the schedule tab opens EXP-001; a deadline is added, opened, edited, prepared for and deleted', async () => {
  const expires = '2028-03-01';
  await renderRouter(routes, { initialUrl: '/calendar', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '만료일 관리' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines'));
  expect(await screen.findByText('아직 만료일이 없어요. 보험·검사처럼 놓치면 안 되는 날을 추가해 보세요.')).toBeTruthy();
  expect(screen.getByText('한 달 안에 만료될 게 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '만료 추가' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/new'));
  await fireEvent.press(await screen.findByRole('radio', { name: '자동차' }));
  await fireEvent.changeText(screen.getByLabelText('기한 이름 (예: 자동차 보험)'), '자동차 검사');
  await fireEvent.changeText(screen.getByLabelText('만료일 (예: 2027-03-01)'), expires);
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/d-1'));
  expect(createDeadline).toHaveBeenCalledWith(expect.objectContaining({
    householdId: 'synthetic-home', category: 'CAR', title: '자동차 검사', expiresOn: expires, assignee: 'synthetic-account', visibility: 'HOUSEHOLD',
  }), 'request');
  expect(await screen.findByRole('header', { name: '자동차 검사' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '수정' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/edit'));
  expect(screen).toHaveSearchParams({ id: 'd-1' });
  const title = await screen.findByLabelText('기한 이름 (예: 자동차 보험)');
  expect(title.props.value).toBe('자동차 검사');
  await fireEvent.changeText(title, '자동차 정기 검사');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/d-1'));
  expect(updateDeadline).toHaveBeenCalledWith(expect.objectContaining({ deadlineId: 'd-1', expectedVersion: 1, title: '자동차 정기 검사' }), 'request');
  expect(await screen.findByRole('header', { name: '자동차 정기 검사' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '준비 할 일 만들기' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/new'));
  expect(screen).toHaveSearchParams({ deadline: 'd-1' });
  expect(await screen.findByText('준비할 만료일: 자동차 정기 검사. 이 만료일을 볼 수 있는 가족에게만 보이고, 그 가족만 담당할 수 있어요.')).toBeTruthy();
});

test('EXP002_BTN_Delete from the edit screen returns to EXP-001', async () => {
  stored = [{
    deadline_id: 'd-9', category: 'DOCUMENT', title: '여권', expires_on: today, status: 'DUE_SOON', days_left: 0, target_member_id: null,
    assignee_id: null, repeat_value: null, repeat_unit: null, reminders: [0], description: null, visibility: 'HOUSEHOLD', members: [],
    owner_id: 'synthetic-account', can_edit: true, can_share: true, reminder_to: 'synthetic-account', allowed_assignees: ['synthetic-account'],
    round: 1, version: 2, created_at: '2026-12-11T01:00:00Z', updated_at: '2026-12-11T01:00:00Z',
  }];
  await renderRouter(routes, { initialUrl: '/deadlines/edit?id=d-9', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '만료일 삭제' }));
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines'));
  expect(deleteDeadline).toHaveBeenCalledWith({ householdId: 'synthetic-home', deadlineId: 'd-9', expectedVersion: 2 }, 'request');
  expect(await screen.findByText('아직 만료일이 없어요. 보험·검사처럼 놓치면 안 되는 날을 추가해 보세요.')).toBeTruthy();
});

test('a prep task for a deadline that cannot be read is not made', async () => {
  await renderRouter(routes, { initialUrl: '/tasks/new?deadline=secret', wrapper: Providers });
  expect(await screen.findByText('만료일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.')).toBeTruthy();
  expect(screen.getByText('준비 할 일은 만료일을 볼 수 있을 때만 만들 수 있어요.')).toBeTruthy();
  expect(screen.queryByLabelText('할 일 이름')).toBeNull();
});

test('a missing deadline leaves for the list', async () => {
  await renderRouter(routes, { initialUrl: '/deadlines/gone', wrapper: Providers });
  expect(await screen.findByText('만료일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '만료일 목록으로' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines'));
});

const birthdayOf = (extra: Partial<Deadline> = {}): Deadline => ({
  deadline_id: 'b-1', category: 'BIRTHDAY', title: '외할머니 생신', expires_on: '2028-03-01', status: 'NORMAL', days_left: 400, target_member_id: null,
  assignee_id: null, repeat_value: 1, repeat_unit: 'YEAR', reminders: [0, 7], description: null, visibility: 'HOUSEHOLD', members: [],
  owner_id: 'synthetic-account', can_edit: true, can_share: true, reminder_to: null, allowed_assignees: ['synthetic-account'], round: 1, version: 1,
  created_at: '2026-12-11T01:00:00Z', updated_at: '2026-12-11T01:00:00Z', ...extra,
});
async function backTo(pathname: string) {
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname(pathname));
}

test('S23-F a family birthday: its own form and titles from EXP-001, an idea opens TSK-002 by name, and it is edited as a birthday', async () => {
  const day = '2028-03-01';
  await renderRouter(routes, { initialUrl: '/deadlines', wrapper: Providers });
  expect(await screen.findByRole('header', { name: '만료일 관리' })).toBeTruthy();
  await fireEvent.press(await screen.findByRole('button', { name: '가족 생일 등록' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/new'));
  expect(screen).toHaveSearchParams({ category: 'BIRTHDAY' });
  expect(await screen.findByRole('header', { name: '가족 생일 등록' })).toBeTruthy();
  // Alone in the household, there is only someone outside it to register.
  await fireEvent.press(await screen.findByRole('radio', { name: '가족 공간에 없는 사람' }));
  await fireEvent.changeText(screen.getByLabelText('생일 이름 (예: 엄마 생일)'), '외할머니 생신');
  await fireEvent.press(screen.getByRole('radio', { name: '아니요 (음력 등)' }));
  await fireEvent.changeText(screen.getByLabelText('생일 날짜 (예: 2027-05-03)'), day);
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/d-1'));
  expect(screen).toHaveSearchParams({ id: 'd-1', category: 'BIRTHDAY' });
  expect(createDeadline).toHaveBeenCalledWith(expect.objectContaining({
    householdId: 'synthetic-home', category: 'BIRTHDAY', title: '외할머니 생신', expiresOn: day, target: null, assignee: null, visibility: 'HOUSEHOLD',
    repeatEnabled: false,
  }), 'request');
  expect(await screen.findByRole('header', { name: '가족 생일' })).toBeTruthy();
  expect(await screen.findByRole('header', { name: '외할머니 생신' })).toBeTruthy();
  expect(screen.queryByRole('header', { name: '만료일 상세' })).toBeNull();

  // An idea starts the prep task with its name, to be ready by the birthday.
  await fireEvent.press(await screen.findByRole('button', { name: '케이크 예약 할 일 만들기' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/new'));
  expect(screen).toHaveSearchParams({ deadline: 'd-1', title: '케이크 예약' });
  expect(await screen.findByText('준비할 생일: 외할머니 생신. 이 생일을 볼 수 있는 가족에게만 보이고, 그 가족만 담당할 수 있어요.')).toBeTruthy();
  expect(screen.getByLabelText('할 일 이름').props.value).toBe('케이크 예약');
  expect(screen.getByLabelText('기한 (선택, 예: 2026-03-01)').props.value).toBe(day);
  await backTo('/deadlines/d-1');
  // The plain button starts with no name.
  await fireEvent.press(await screen.findByRole('button', { name: '준비 할 일 만들기' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/new'));
  expect(screen).toHaveSearchParams({ deadline: 'd-1' });
  await backTo('/deadlines/d-1');

  await fireEvent.press(await screen.findByRole('button', { name: '수정' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/edit'));
  expect(screen).toHaveSearchParams({ id: 'd-1', category: 'BIRTHDAY' });
  expect(await screen.findByRole('header', { name: '가족 생일 수정' })).toBeTruthy();
  const name = await screen.findByLabelText('생일 이름 (예: 엄마 생일)');
  expect(name.props.value).toBe('외할머니 생신');
  expect(screen.queryByLabelText('기한 이름 (예: 자동차 보험)')).toBeNull();
  await fireEvent.changeText(name, '외할머니 팔순');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/d-1'));
  expect(updateDeadline).toHaveBeenCalledWith(expect.objectContaining({ deadlineId: 'd-1', expectedVersion: 1, category: 'BIRTHDAY', title: '외할머니 팔순' }), 'request');
  expect(await screen.findByRole('header', { name: '외할머니 팔순' })).toBeTruthy();
});

test('S23-F the family tab opens the birthdays: the same list under their title, and a row opens under the birthday\'s', async () => {
  stored = [birthdayOf(), birthdayOf({ deadline_id: 'car', category: 'CAR', title: '자동차 검사', assignee_id: 'synthetic-account', reminder_to: 'synthetic-account' })];
  await renderRouter(routes, { initialUrl: '/family', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '가족 생일 보기' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines'));
  expect(screen).toHaveSearchParams({ category: 'BIRTHDAY' });
  expect(await screen.findByRole('header', { name: '가족 생일' })).toBeTruthy();
  expect(await screen.findByRole('radio', { name: '생일', checked: true })).toBeTruthy();
  expect(await screen.findByText('생일 1개')).toBeTruthy();
  expect(jest.mocked(listDeadlines).mock.lastCall?.[0].filters.category).toBe('BIRTHDAY');
  expect(screen.queryByRole('button', { name: /^자동차 검사, / })).toBeNull();
  await fireEvent.press(await screen.findByRole('button', { name: /^외할머니 생신, 생일 / }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/b-1'));
  expect(screen).toHaveSearchParams({ id: 'b-1', category: 'BIRTHDAY' });
  expect(await screen.findByRole('header', { name: '가족 생일' })).toBeTruthy();
  await backTo('/deadlines');

  // From the list its form is the birthday's, and saving comes back under the birthday's title.
  await fireEvent.press(await screen.findByRole('button', { name: '가족 생일 등록' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/new'));
  expect(screen).toHaveSearchParams({ category: 'BIRTHDAY' });
  await backTo('/deadlines');

  // The whole list opens an expiry without the hint, and a birthday with it.
  await act(async () => { router.replace('/deadlines'); });
  expect(await screen.findByRole('header', { name: '만료일 관리' })).toBeTruthy();
  await fireEvent.press(await screen.findByRole('button', { name: /^자동차 검사, / }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/car'));
  expect(screen).toHaveSearchParams({ id: 'car' });
  expect(await screen.findByRole('header', { name: '만료일 상세' })).toBeTruthy();
  await fireEvent.press(await screen.findByRole('button', { name: '수정' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/edit'));
  expect(screen).toHaveSearchParams({ id: 'car' });
  expect(await screen.findByRole('header', { name: '만료일 수정' })).toBeTruthy();
});

test('S23-F EXP-003 names itself by what it reads: a push or an old link carries no hint, and a wrong hint is corrected', async () => {
  stored = [birthdayOf(), birthdayOf({ deadline_id: 'car', category: 'CAR', title: '자동차 검사', assignee_id: 'synthetic-account', reminder_to: 'synthetic-account' })];
  await renderRouter(routes, { initialUrl: '/deadlines/b-1', wrapper: Providers });
  expect(await screen.findByRole('header', { name: '외할머니 생신' })).toBeTruthy();
  expect(await screen.findByRole('header', { name: '가족 생일' })).toBeTruthy();
  expect(screen.queryByRole('header', { name: '만료일 상세' })).toBeNull();

  // What was learned belongs to that deadline: the same screen given another id starts from that one's own hint.
  const gate = () => {
    let open: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => { open = resolve; });
    return { closed, open: () => open() };
  };
  const read = jest.mocked(getDeadline).getMockImplementation()!;
  let held = gate();
  jest.mocked(getDeadline).mockImplementation(async (...found) => { await held.closed; return read(...found); });
  await act(async () => { router.setParams({ id: 'car' }); });
  await waitFor(() => expect(screen).toHavePathname('/deadlines/car'));
  expect(await screen.findByRole('header', { name: '만료일 상세' })).toBeTruthy();
  expect(screen.queryByRole('header', { name: '가족 생일' })).toBeNull();
  expect(screen.queryByRole('header', { name: '자동차 검사' })).toBeNull();
  await act(async () => { held.open(); });
  expect(await screen.findByRole('header', { name: '자동차 검사' })).toBeTruthy();
  expect(screen.getByRole('header', { name: '만료일 상세' })).toBeTruthy();

  await act(async () => { router.replace('/deadlines/car?category=BIRTHDAY'); });
  expect(await screen.findByRole('header', { name: '자동차 검사' })).toBeTruthy();
  expect(await screen.findByRole('header', { name: '만료일 상세' })).toBeTruthy();
  expect(screen.queryByRole('header', { name: '가족 생일' })).toBeNull();

  // What cannot be read keeps the words of an expiry: it does not say that it was a birthday.
  await act(async () => { router.replace('/deadlines/hidden'); });
  expect(await screen.findByText('만료일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.')).toBeTruthy();
  expect(screen.getByRole('header', { name: '만료일 상세' })).toBeTruthy();

  // Until it is read, the hint in the link names it: the lists open a birthday with the hint.
  held = gate();
  await act(async () => { router.replace('/deadlines/b-1?category=BIRTHDAY'); });
  expect(await screen.findByRole('header', { name: '가족 생일' })).toBeTruthy();
  expect(screen.queryByRole('header', { name: '외할머니 생신' })).toBeNull();
  await act(async () => { held.open(); });
  expect(await screen.findByRole('header', { name: '외할머니 생신' })).toBeTruthy();
  expect(screen.getByRole('header', { name: '가족 생일' })).toBeTruthy();
});

test('S23-F TSK-002 takes a name to start from, trimmed and cut to what the form allows', async () => {
  await renderRouter(routes, { initialUrl: `/tasks/new?title=${encodeURIComponent(`  ${'가'.repeat(120)}  `)}`, wrapper: Providers });
  expect((await screen.findByLabelText('할 일 이름')).props.value).toBe('가'.repeat(100));
  await act(async () => { router.replace('/tasks/new?title=%20%20'); });
  await waitFor(() => expect(screen.getByLabelText('할 일 이름').props.value).toBe(''));
  await act(async () => { router.replace(`/tasks/new?title=${encodeURIComponent('편지 쓰기')}`); });
  await waitFor(() => expect(screen.getByLabelText('할 일 이름').props.value).toBe('편지 쓰기'));
  // Not a prep task: it keeps the usual day.
  expect(screen.getByLabelText('기한 (선택, 예: 2026-03-01)').props.value).toBe(today);
});
