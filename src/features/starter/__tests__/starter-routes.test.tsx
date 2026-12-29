import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { Stack } from 'expo-router';
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Tasks from '../../../../app/(tabs)/tasks';
import NewConsumableRoute from '../../../../app/consumables/new';
import NewDeadlineRoute from '../../../../app/deadlines/new';
import StarterRoute from '../../../../app/starter';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { createDeadline } from '@/features/deadlines/deadlines';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { setTaskRepeat } from '@/features/tasks/repeat';
import { createTask, listTasks, type TaskSummary } from '@/features/tasks/tasks';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
  listHouseholdMembers: jest.fn().mockResolvedValue([{ household_id: 'synthetic-home', user_id: 'synthetic-account', role: 'ADMIN', joined_at: '2026-01-01T00:00:00Z' }]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/features/tasks/tasks', () => ({
  ...jest.requireActual('@/features/tasks/tasks'), listTasks: jest.fn(), createTask: jest.fn(), createTaskRequestId: jest.fn(() => 'request'),
}));
jest.mock('@/features/tasks/repeat', () => ({
  ...jest.requireActual('@/features/tasks/repeat'), setTaskRepeat: jest.fn(),
  fillTaskOccurrences: jest.fn(async () => ({ household_id: 'synthetic-home', through: '2027-03-23', generated: 0 })),
}));
jest.mock('@/features/deadlines/deadlines', () => ({
  ...jest.requireActual('@/features/deadlines/deadlines'), createDeadline: jest.fn(), createDeadlineRequestId: jest.fn(() => 'request'),
}));

// A minimal stand-in for the server: what was saved is what the next read returns.
let stored: TaskSummary[] = [];
beforeEach(() => {
  stored = [];
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(listTasks).mockImplementation(async ({ filters }) => {
    const rows = stored.filter((row) => filters.status === 'ALL' || row.status === filters.status);
    return { rows: rows.map((row) => ({ ...row, total_count: rows.length })), next: null };
  });
  jest.mocked(createTask).mockImplementation(async (input) => {
    const id = `occ-${stored.length + 1}`;
    stored.push({
      occurrence_id: id, task_id: `task-${id}`, title: input.title.trim(), priority: input.priority, due_date: input.dueDate || null, due_time: null,
      status: 'READY', overdue: false, assignees: [...input.assignees], item_id: null, version: 1, updated_at: '2026-12-23T03:00:00Z', total_count: 0,
      step_count: 0, done_step_count: 0, repeating: false,
    });
    return { household_id: input.householdId, task_id: `task-${id}`, occurrence_id: id, version: 1 };
  });
  jest.mocked(setTaskRepeat).mockImplementation(async (input) => {
    stored = stored.map((row) => (row.occurrence_id === input.occurrenceId ? { ...row, repeating: input.draft.enabled, version: row.version + 1 } : row));
    return { household_id: input.householdId, occurrence_id: input.occurrenceId, task_id: `task-${input.occurrenceId}`, rule_id: 'rule-1', version: 2, generated: 13, removed: 0 };
  });
  jest.mocked(createDeadline).mockImplementation(async (input) => (
    { household_id: input.householdId, deadline_id: 'd-1', version: 1, round: 1, status: 'NORMAL', reminders_scheduled: 3 }));
});

function Providers({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <AuthProvider><HouseholdProvider>{children}</HouseholdProvider></AuthProvider>
  </SafeAreaProvider>;
}
const stub = (text: string) => function Stub() { return <Text>{text}</Text>; };
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': TabLayout, '(tabs)/index': stub('홈'), '(tabs)/tasks': Tasks,
  starter: StarterRoute, 'deadlines/new': NewDeadlineRoute, 'deadlines/[id]': stub('만료일 상세'), 'deadlines/index': stub('만료일 목록'),
  'consumables/new': NewConsumableRoute, 'consumables/index': stub('소모품 목록'),
  start: stub('시작 화면'), households: stub('가족 공간 선택'),
};
const titleField = () => screen.findByLabelText('기한 이름 (예: 자동차 보험)');
const nameField = () => screen.findByLabelText('소모품 이름 (예: 정수기 필터)');

test('S23-C the tasks tab opens the starter kit; a chore registered there is in the tasks tab and cannot be picked again', async () => {
  await renderRouter(routes, { initialUrl: '/tasks', wrapper: Providers });
  expect(await screen.findByText('지금 할 집안일이 없어요. 하나 추가해 보세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '생활 묶음: 자주 하는 일 고르기' }));
  await waitFor(() => expect(screen).toHavePathname('/starter'));
  await fireEvent.press(await screen.findByRole('switch', { name: '화분 물주기' }));
  await fireEvent.press(screen.getByRole('radio', { name: '매주' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '일' }));
  await fireEvent.press(screen.getByRole('button', { name: '고른 1개 등록' }));
  expect(await screen.findByText('집안일 1개를 등록했어요.')).toBeTruthy();
  expect(createTask).toHaveBeenCalledWith(expect.objectContaining({ householdId: 'synthetic-home', title: '화분 물주기', assignees: ['synthetic-account'], picture: 'PLANT' }), 'request',
    { dropUnknownPicture: true });
  expect(setTaskRepeat).toHaveBeenCalledWith(expect.objectContaining({ householdId: 'synthetic-home', occurrenceId: 'occ-1', expectedVersion: 1 }), 'request');

  // TSK-001 reads again on return and shows it.
  await fireEvent.press(screen.getByRole('button', { name: '집안일 보기' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks'));
  expect(await screen.findByRole('button', { name: /^화분 물주기, / })).toBeTruthy();
  expect(screen.queryByText('집안일 1개를 등록했어요.')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: '생활 묶음: 자주 하는 일 고르기' }));
  await waitFor(() => expect(screen).toHavePathname('/starter'));
  expect(await screen.findByLabelText('화분 물주기, 이미 반복 중이에요')).toBeTruthy();
  expect(screen.queryByRole('switch', { name: /^화분 물주기/ })).toBeNull();
  expect(screen.getByRole('button', { name: '화분 물주기 등록 취소' })).toBeEnabled();
  expect(screen.getByRole('switch', { name: '청소기 돌리기' })).toBeEnabled();
});

test('S23-C a deadline shortcut opens EXP-002 with its name and category, and what is saved is that deadline', async () => {
  await renderRouter(routes, { initialUrl: '/starter', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '자동차 보험 만료일 등록' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/new'));
  expect(screen).toHaveSearchParams({ title: '자동차 보험', category: 'CAR' });
  expect((await titleField()).props.value).toBe('자동차 보험');
  expect(screen.getByRole('radio', { name: '자동차', checked: true })).toBeTruthy();
  // Nothing was typed, so leaving asks nothing and returns to the kit.
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  await waitFor(() => expect(screen).toHavePathname('/starter'));

  await fireEvent.press(await screen.findByRole('button', { name: '운전면허 갱신 만료일 등록' }));
  await waitFor(() => expect(screen).toHaveSearchParams({ title: '운전면허 갱신', category: 'DOCUMENT' }));
  expect((await titleField()).props.value).toBe('운전면허 갱신');
  expect(screen.getByRole('radio', { name: '자동차', checked: false })).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('만료일 (예: 2027-03-01)'), '2031-05-20');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/deadlines/d-1'));
  expect(createDeadline).toHaveBeenCalledWith(expect.objectContaining({
    householdId: 'synthetic-home', title: '운전면허 갱신', category: 'DOCUMENT', expiresOn: '2031-05-20',
  }), 'request');
});

test('S23-C a consumable shortcut opens CNS-002 with its name and cycle; the item it belongs to is still to choose', async () => {
  await renderRouter(routes, { initialUrl: '/starter', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '정수기 필터 소모품 등록, 6개월마다 교체' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/new'));
  expect(screen).toHaveSearchParams({ name: '정수기 필터', cycle: '6', unit: 'MONTH' });
  expect((await nameField()).props.value).toBe('정수기 필터');
  expect(screen.getByLabelText('교체 주기 (1~999)').props.value).toBe('6');
  expect(screen.getByRole('radio', { name: '개월', checked: true })).toBeTruthy();
  expect(screen.getByText('관련 물건을 아직 고르지 않았어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  await waitFor(() => expect(screen).toHavePathname('/starter'));
  expect(await screen.findByRole('button', { name: '수세미 소모품 등록, 1개월마다 교체' })).toBeTruthy();
});

const long = '가'.repeat(120);
test.each([
  ['a blank name and an unknown category', '/deadlines/new?title=%20%20&category=NOPE', ''],
  ['a name given twice', '/deadlines/new?title=a&title=b&category=CAR&category=PET', ''],
  ['a name longer than the field takes', `/deadlines/new?title=${encodeURIComponent(long)}&category=`, '가'.repeat(100)],
])('S23-C EXP-002 leaves out %s', async (_what, url, title) => {
  await renderRouter(routes, { initialUrl: url, wrapper: Providers });
  expect((await titleField()).props.value).toBe(title);
  expect(screen.getAllByRole('radio', { checked: true }).map((choice) => choice.props.accessibilityLabel)).not.toContain('자동차');
  // No category came in, so the form still asks for one.
  await fireEvent.changeText(screen.getByLabelText('만료일 (예: 2027-03-01)'), '2031-05-20');
  await fireEvent.changeText(await titleField(), '여권');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('카테고리를 골라 주세요.')).toBeTruthy();
  expect(createDeadline).not.toHaveBeenCalled();
});

test.each([
  ['a cycle of zero', '/consumables/new?name=%EC%B9%AB%EC%86%94&cycle=0&unit=WEEK', '칫솔'],
  ['a cycle past the limit', '/consumables/new?name=%EC%B9%AB%EC%86%94&cycle=1000&unit=WEEK', '칫솔'],
  ['a cycle that is not a number', '/consumables/new?name=%EC%B9%AB%EC%86%94&cycle=6x&unit=WEEK', '칫솔'],
  ['a cycle that is not a whole number', '/consumables/new?name=%EC%B9%AB%EC%86%94&cycle=6.5&unit=WEEK', '칫솔'],
  ['a cycle written as a power', '/consumables/new?name=%EC%B9%AB%EC%86%94&cycle=1e2&unit=WEEK', '칫솔'],
  ['an unknown unit', '/consumables/new?name=%EC%B9%AB%EC%86%94&cycle=6&unit=YEAR', '칫솔'],
  ['a cycle without its unit', '/consumables/new?name=%EC%B9%AB%EC%86%94&cycle=6', '칫솔'],
  ['values given twice', '/consumables/new?name=a&name=b&cycle=6&cycle=9&unit=WEEK&unit=DAY', ''],
])('S23-C CNS-002 leaves out %s', async (_what, url, name) => {
  await renderRouter(routes, { initialUrl: url, wrapper: Providers });
  expect((await nameField()).props.value).toBe(name);
  // The form's own defaults.
  expect(screen.getByLabelText('교체 주기 (1~999)').props.value).toBe('3');
  expect(screen.getByRole('radio', { name: '개월', checked: true })).toBeTruthy();
});

test.each([
  ['weeks', '/consumables/new?name=%20%EC%88%98%EC%84%B8%EB%AF%B8%20&cycle=2&unit=WEEK', '2', '주'],
  ['the longest cycle', '/consumables/new?name=%EC%88%98%EC%84%B8%EB%AF%B8&cycle=999&unit=DAY', '999', '일'],
])('S23-C CNS-002 takes a cycle in %s as given', async (_what, url, cycle, unit) => {
  await renderRouter(routes, { initialUrl: url, wrapper: Providers });
  expect((await nameField()).props.value).toBe('수세미');
  expect(screen.getByLabelText('교체 주기 (1~999)').props.value).toBe(cycle);
  expect(screen.getByRole('radio', { name: unit, checked: true })).toBeTruthy();
});
