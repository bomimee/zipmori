import type { PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Home from '../../../../app/(tabs)';
import Tasks from '../../../../app/(tabs)/tasks';
import TaskDetailRoute from '../../../../app/tasks/[id]';
import NewTaskRoute from '../../../../app/tasks/new';
import EditTaskRoute from '../../../../app/tasks/edit';
import TaskStepsRoute from '../../../../app/tasks/steps';
import TaskRepeatRoute from '../../../../app/tasks/repeat';
import ItemDetailRoute from '../../../../app/items/[id]';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { getItem, type Item } from '@/features/items/items';
import { fillTaskOccurrences, setTaskRepeat } from '../repeat';
import {
  addTaskStep, changeTaskStatus, createTask, getTask, listItemTasks, listTaskHistory, listTaskSteps, listTasks, updateTask, type Task, type TaskStep,
} from '../tasks';

jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
  listHouseholdMembers: jest.fn().mockResolvedValue([
    { household_id: 'synthetic-home', user_id: 'synthetic-account', role: 'ADMIN', joined_at: '2026-01-01T00:00:00Z' },
    { household_id: 'synthetic-home', user_id: 'partner-account', role: 'MEMBER', joined_at: '2026-02-01T00:00:00Z' },
  ]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
// ITM-003 lists linked consumables; none exist in these scenarios.
jest.mock('@/features/consumables/consumables', () => ({
  ...jest.requireActual('@/features/consumables/consumables'), listConsumables: jest.fn(async () => ({ rows: [], next: null })),
}));
jest.mock('@/features/photos/photos', () => ({ ...jest.requireActual('@/features/photos/photos'), listPhotos: jest.fn(async () => []) }));
jest.mock('@/features/items/items', () => ({ ...jest.requireActual('@/features/items/items'), getItem: jest.fn() }));
jest.mock('../tasks', () => ({
  ...jest.requireActual('../tasks'),
  listTasks: jest.fn(), getTask: jest.fn(), listTaskEvents: jest.fn(async () => []), createTask: jest.fn(), updateTask: jest.fn(),
  changeTaskStatus: jest.fn(), createTaskRequestId: jest.fn(() => 'request'), listTaskSteps: jest.fn(), addTaskStep: jest.fn(),
  listItemTasks: jest.fn(), listTaskHistory: jest.fn(async () => ({ rows: [], next: null })),
}));
jest.mock('../repeat', () => ({
  ...jest.requireActual('../repeat'), fillTaskOccurrences: jest.fn(async () => ({ household_id: 'synthetic-home', through: '2027-03-11', generated: 0 })),
  setTaskRepeat: jest.fn(), previewTaskRepeat: jest.fn(),
}));

const purifier: Item = {
  id: 'purifier', location_id: 'living', name: '공기청정기', category: 'APPLIANCE', quantity: 1, tags: [], version: 1,
  updated_at: '2026-12-11T01:00:00Z', location_path: [{ id: 'living', name: '거실' }], description: null, brand: null, model_name: null,
  purchase_date: null, created_at: '2026-12-11T01:00:00Z', last_verified_at: '2026-12-11T01:00:00Z', last_verified_by: 'synthetic-account',
};
// A minimal stand-in for the server: what was saved is what the next read returns.
let stored: Task[] = [];
let steps: TaskStep[] = [];
beforeEach(() => {
  stored = [];
  steps = [];
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(getItem).mockImplementation(async (_household, id) => {
    if (id !== 'purifier') throw { code: 'PT404', message: 'NOT_FOUND' };
    return purifier;
  });
  jest.mocked(listTasks).mockImplementation(async () => ({ rows: stored.map((row) => ({ ...row, total_count: stored.length })), next: null }));
  jest.mocked(getTask).mockImplementation(async (_household, id) => {
    const row = stored.find((entry) => entry.occurrence_id === id);
    if (!row) throw { code: 'PT404', message: 'NOT_FOUND' };
    return { ...row, step_count: steps.length, done_step_count: steps.filter((step) => step.completed_at).length };
  });
  jest.mocked(listTaskSteps).mockImplementation(async () => steps);
  // ITM003_LinkedTasks: the tasks saved with that item.
  jest.mocked(listItemTasks).mockImplementation(async (_household, itemId) => stored.filter((row) => row.item_id === itemId).map((row) => ({
    occurrence_id: row.occurrence_id, task_id: row.task_id, title: row.title, status: row.status, due_date: row.due_date, due_time: row.due_time,
    overdue: row.overdue, assignees: row.assignees, repeating: row.repeating, completed_at: row.completed_at, total_count: 1,
  })));
  jest.mocked(addTaskStep).mockImplementation(async (input) => {
    steps = [...steps, { id: `step-${steps.length + 1}`, title: input.title.trim(), description: null, assignee_id: input.assignee,
      step_position: steps.length + 1, completed_at: null, completed_by: null, version: 1 }];
    return { step_id: `step-${steps.length}` } as never;
  });
  jest.mocked(createTask).mockImplementation(async (input) => {
    stored.push({
      occurrence_id: 'occ-1', task_id: 'task-1', title: input.title.trim(), priority: input.priority, due_date: input.dueDate || null,
      due_time: input.dueTime ? `${input.dueTime}:00` : null, status: 'READY', overdue: false, assignees: [...input.assignees].sort(),
      item_id: input.item?.id ?? null, item_name: input.item?.name ?? null, version: 1, updated_at: '2026-12-11T01:00:00Z',
      description: input.description.trim() || null, notify: input.notify, started_at: null, started_by: null, completed_at: null,
      completed_by: null, created_by: 'synthetic-account', created_at: '2026-12-11T01:00:00Z', step_count: 0, done_step_count: 0, repeating: false, repeat: null,
    });
    return { household_id: input.householdId, task_id: 'task-1', occurrence_id: 'occ-1', version: 1 };
  });
  jest.mocked(updateTask).mockImplementation(async (input) => {
    stored = stored.map((row) => (row.occurrence_id === input.occurrenceId ? { ...row, title: input.title.trim(), version: row.version + 1 } : row));
    return { household_id: input.householdId, task_id: 'task-1', occurrence_id: input.occurrenceId, version: input.expectedVersion + 1 };
  });
  jest.mocked(changeTaskStatus).mockImplementation(async (input) => {
    stored = stored.map((row) => (row.occurrence_id === input.occurrenceId
      ? { ...row, status: 'DONE', completed_at: '2026-12-11T02:00:00Z', completed_by: 'synthetic-account', version: row.version + 1 } : row));
    return { household_id: input.householdId, occurrence_id: input.occurrenceId, status: 'DONE', version: 2 };
  });
  jest.mocked(setTaskRepeat).mockImplementation(async (input) => {
    const { draft } = input;
    stored = stored.map((row) => (row.occurrence_id === input.occurrenceId ? {
      ...row, version: row.version + 1, repeating: draft.enabled, repeat: {
        rule_id: 'rule-1', frequency: draft.frequency, interval: Number(draft.interval), weekdays: draft.weekdays, day_of_month: null,
        starts_on: row.due_date!, end_date: null, notify_before: Number(draft.notifyBefore), active: draft.enabled, scheduled_date: row.due_date,
        rotation: draft.assign === 'ROTATE' ? draft.rotation : null,
      },
    } : row));
    return { household_id: input.householdId, occurrence_id: input.occurrenceId, task_id: 'task-1', rule_id: 'rule-1', version: 2, generated: 13, removed: 0 };
  });
});

function Providers({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <AuthProvider><HouseholdProvider>{children}</HouseholdProvider></AuthProvider>
  </SafeAreaProvider>;
}
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': TabLayout, '(tabs)/index': Home, '(tabs)/tasks': Tasks,
  'tasks/[id]': TaskDetailRoute, 'tasks/new': NewTaskRoute, 'tasks/edit': EditTaskRoute, 'tasks/steps': TaskStepsRoute, 'tasks/repeat': TaskRepeatRoute, 'items/[id]': ItemDetailRoute,
  start: () => <Text>시작 화면</Text>, households: () => <Text>가족 공간 선택</Text>,
};

test('the tasks tab adds a task, opens it, completes it and returns to it after an edit', async () => {
  await renderRouter(routes, { initialUrl: '/tasks', wrapper: Providers });
  expect(await screen.findByText('지금 할 집안일이 없어요. 하나 추가해 보세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '집안일 추가' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/new'));
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '분리수거');
  await fireEvent.press(await screen.findByRole('checkbox', { name: '구성원 partner-' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/occ-1'));
  expect(createTask).toHaveBeenCalledWith(expect.objectContaining({ householdId: 'synthetic-home', assignees: ['synthetic-account', 'partner-account'] }), 'request');
  expect(await screen.findByRole('header', { name: '분리수거' })).toBeTruthy();
  expect(screen.getByText('담당: 나, 구성원 partner-')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '완료' }));
  expect(await screen.findByText('상태: 완료')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '수정' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/edit'));
  expect(screen).toHaveSearchParams({ id: 'occ-1' });
  const title = await screen.findByLabelText('집안일 이름');
  expect(title.props.value).toBe('분리수거');
  await fireEvent.changeText(title, '분리수거 (화요일)');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/occ-1'));
  expect(updateTask).toHaveBeenCalledWith(expect.objectContaining({ occurrenceId: 'occ-1', expectedVersion: 2, title: '분리수거 (화요일)' }), 'request');
  expect(await screen.findByRole('header', { name: '분리수거 (화요일)' })).toBeTruthy();
});

test('S24-F the tab has what is to do and what is behind, by its address too; a past chore opens its detail and coming back shows the history again', async () => {
  const receipt = await createTask({ householdId: 'synthetic-home', title: '분리수거', description: '', priority: 'NORMAL', dueDate: '2026-12-11', dueTime: '', assignees: ['synthetic-account'], item: null, notify: true }, 'request');
  stored = stored.map((row) => ({ ...row, status: 'SKIPPED' }));
  jest.mocked(listTaskHistory).mockImplementation(async () => ({ next: null, rows: stored.map((row) => ({
    occurrence_id: row.occurrence_id, task_id: row.task_id, title: row.title, picture: null, status: row.status as 'SKIPPED' | 'DONE', day: '2026-12-11',
    ended_at: '2026-12-11T02:00:00Z', ended_by: row.completed_by, next_due_date: null,
  })) }));
  await renderRouter(routes, { initialUrl: '/tasks', wrapper: Providers });
  const [open, history] = [await screen.findByRole('button', { name: '할 것 보기' }), screen.getByRole('button', { name: '지난 기록 보기' })];
  expect([open, history].map((tab) => tab.props.accessibilityState.selected)).toEqual([true, false]);
  expect(listTaskHistory).not.toHaveBeenCalled();
  await fireEvent.press(history);
  expect(screen).toHaveSearchParams({ view: 'history' });
  await fireEvent.press(await screen.findByRole('button', { name: '분리수거, 넘어갔어요' }));
  expect(screen.queryByRole('button', { name: '집안일 추가' })).toBeNull();
  await waitFor(() => expect(screen).toHavePathname(`/tasks/${receipt.occurrence_id}`));
  await fireEvent.press(await screen.findByRole('button', { name: '사실 했어요' }));
  expect(await screen.findByText('상태: 완료')).toBeTruthy();
  await act(async () => { router.back(); });
  expect(await screen.findByRole('button', { name: '분리수거, 오전 11시 · 나' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '할 것 보기' }));
  expect(await screen.findByRole('button', { name: '집안일 추가' })).toBeTruthy();
  await screen.unmount();
  await renderRouter(routes, { initialUrl: '/tasks?view=history', wrapper: Providers });
  expect(await screen.findByRole('button', { name: '분리수거, 오전 11시 · 나' })).toBeTruthy();
});

test('ITM003_BTN_AddTask opens a new task linked to the item, and ITM003_LinkedTasks lists and opens it', async () => {
  await renderRouter(routes, { initialUrl: '/items/purifier', wrapper: Providers });
  expect(await screen.findByText('연결된 집안일이 없어요.')).toBeTruthy();
  await fireEvent.press(await screen.findByRole('button', { name: '이 물건 관련 집안일 추가' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/new'));
  expect(screen).toHaveSearchParams({ item: 'purifier' });
  expect(await screen.findByText('관련 물건: 공기청정기')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('집안일 이름'), '필터 교체');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/occ-1'));
  expect(createTask).toHaveBeenCalledWith(expect.objectContaining({ title: '필터 교체', item: { id: 'purifier', name: '공기청정기' } }), 'request');
  expect(await screen.findByRole('button', { name: '관련 물건: 공기청정기' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '관련 물건: 공기청정기' }));
  await waitFor(() => expect(screen).toHavePathname('/items/purifier'));
  await fireEvent.press(await screen.findByRole('button', { name: /필터 교체/ }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/occ-1'));
  expect(listItemTasks).toHaveBeenCalledWith('synthetic-home', 'purifier');
});

test('a task link to an item that is gone offers to continue without it', async () => {
  await renderRouter(routes, { initialUrl: '/tasks/new?item=gone', wrapper: Providers });
  expect(await screen.findByText('물건을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '물건 없이 집안일 만들기' }));
  expect(await screen.findByText('관련 물건 없음')).toBeTruthy();
});

test('TSK003_BTN_Steps opens the steps of the task and the detail shows the new progress on return', async () => {
  stored.push({
    occurrence_id: 'occ-1', task_id: 'task-1', title: '대청소', priority: 'NORMAL', due_date: null, due_time: null, status: 'READY', overdue: false,
    assignees: ['synthetic-account'], item_id: null, item_name: null, version: 1, updated_at: '2026-12-11T01:00:00Z', description: null, notify: true,
    started_at: null, started_by: null, completed_at: null, completed_by: null, created_by: 'synthetic-account', created_at: '2026-12-11T01:00:00Z',
    step_count: 0, done_step_count: 0, repeating: false, repeat: null,
  });
  await renderRouter(routes, { initialUrl: '/tasks/occ-1', wrapper: Providers });
  expect(await screen.findByText('진행률: 단계 없음')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '세부 단계' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/steps'));
  expect(screen).toHaveSearchParams({ id: 'occ-1' });
  await fireEvent.changeText(await screen.findByLabelText('새 단계 이름'), '창문 닦기');
  await fireEvent.press(screen.getByRole('button', { name: '단계 추가' }));
  expect(await screen.findByText('진행률: 0/1 단계 완료')).toBeTruthy();
  expect(addTaskStep).toHaveBeenCalledWith(expect.objectContaining({ householdId: 'synthetic-home', occurrenceId: 'occ-1', title: '창문 닦기' }), 'request');
  await fireEvent.press(screen.getByRole('button', { name: '집안일 상세로 돌아가기' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/occ-1'));
  expect(await screen.findByText('진행률: 0/1 단계 완료')).toBeTruthy();
  expect(screen.getByText('남은 단계 1개를 모두 끝내야 집안일을 완료할 수 있어요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '완료' })).toBeDisabled();
});

const weekdayOf = (day: string) => ['일', '월', '화', '수', '목', '금', '토'][new Date(`${day}T00:00:00Z`).getUTCDay()];

test('TSK003_BTN_Repeat saves a rule from the occurrence and the detail shows it on return', async () => {
  const due = '2027-03-01';
  stored.push({
    occurrence_id: 'occ-1', task_id: 'task-1', title: '분리수거', priority: 'NORMAL', due_date: due, due_time: null, status: 'READY', overdue: false,
    assignees: ['synthetic-account'], item_id: null, item_name: null, version: 1, updated_at: '2026-12-11T01:00:00Z', description: null, notify: true,
    started_at: null, started_by: null, completed_at: null, completed_by: null, created_by: 'synthetic-account', created_at: '2026-12-11T01:00:00Z',
    step_count: 0, done_step_count: 0, repeating: false, repeat: null,
  });
  await renderRouter(routes, { initialUrl: '/tasks/occ-1', wrapper: Providers });
  expect(await screen.findByText('반복: 안 함')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '반복 설정' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/repeat'));
  expect(screen).toHaveSearchParams({ id: 'occ-1' });
  await fireEvent.press(await screen.findByRole('radio', { name: '반복 사용' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/occ-1'));
  expect(await screen.findByText('반복: 매주 월')).toBeTruthy();
  expect(setTaskRepeat).toHaveBeenCalledWith(expect.objectContaining({ householdId: 'synthetic-home', occurrenceId: 'occ-1', expectedVersion: 1 }), 'request');
});

test('S23-H turns chosen in TSK-005 are saved in the order pressed and the detail names them on return', async () => {
  stored.push({
    occurrence_id: 'occ-1', task_id: 'task-1', title: '분리수거', priority: 'NORMAL', due_date: '2027-03-01', due_time: null, status: 'READY', overdue: false,
    assignees: ['synthetic-account'], item_id: null, item_name: null, version: 1, updated_at: '2026-12-11T01:00:00Z', description: null, notify: true,
    started_at: null, started_by: null, completed_at: null, completed_by: null, created_by: 'synthetic-account', created_at: '2026-12-11T01:00:00Z',
    step_count: 0, done_step_count: 0, repeating: false, repeat: null,
  });
  await renderRouter(routes, { initialUrl: '/tasks/occ-1', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '반복 설정' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/repeat'));
  await fireEvent.press(await screen.findByRole('radio', { name: '반복 사용' }));
  // The family of the household in use: me and one more.
  await fireEvent.press(await screen.findByRole('radio', { name: '돌아가며 한 명씩' }));
  expect(screen.getByRole('checkbox', { name: '나', checked: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: '구성원 partner-' }));
  expect(screen.getByText('이 회차 담당은 그대로예요(나). 다음 회차부터 구성원 partner- → 나 순서로 한 명씩 맡아요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/occ-1'));
  expect(await screen.findByText('반복: 매주 월 · 돌아가며 나 → 구성원 partner-')).toBeTruthy();
  expect(setTaskRepeat).toHaveBeenCalledWith(expect.objectContaining({
    householdId: 'synthetic-home', occurrenceId: 'occ-1', expectedVersion: 1,
    draft: expect.objectContaining({ assign: 'ROTATE', rotation: ['synthetic-account', 'partner-account'] }),
  }), 'request');
});

test('S24-C a repeat is chosen while the task is added, and saving opens the new task already repeating', async () => {
  await renderRouter(routes, { initialUrl: '/tasks', wrapper: Providers });
  await waitFor(() => expect(fillTaskOccurrences).toHaveBeenCalledWith('synthetic-home'));
  expect(screen.queryByRole('button', { name: '반복 집안일 추가' })).toBeNull();
  await fireEvent.press(await screen.findByRole('button', { name: '집안일 추가' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/new'));
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '화분 물 주기');
  await fireEvent.press(screen.getByRole('radio', { name: '매주' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(screen).toHavePathname('/tasks/occ-1'));
  expect(await screen.findByText(`반복: 매주 ${weekdayOf(stored[0].due_date!)}`)).toBeTruthy();
  expect(setTaskRepeat).toHaveBeenCalledTimes(1);
});
