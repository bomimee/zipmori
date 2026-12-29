import type { ReactElement } from 'react';
import { AppState, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listHouseholdMembers, type HouseholdMember } from '@/features/household/household';
import { useMemberNames } from '@/features/household/MemberNames';
import { listItems, type ItemSummary } from '@/features/items/items';
import { getStickerBook, parseStickerBook } from '@/features/stickers/stickers';
import { createThanksRequestId, listTaskThanks, sendTaskThanks, type TaskThanks } from '@/features/thanks/thanks';
import { addDays, householdToday } from '@/shared/dates';
import { TaskDetail } from '../TaskDetail';
import { TaskForm } from '../TaskForm';
import { TaskList } from '../TaskList';
import { fillTaskOccurrences, isoWeekday, isoWeekdayLabels, setTaskRepeat, type RepeatDraft, type TaskRepeat } from '../repeat';
import {
  changeTaskStatus, createTask, createTaskRequestId, defaultTaskFilters, deleteTask, formatDue, getTask, listTaskEvents, listTasks, updateTask,
  type Task, type TaskSummary,
} from '../tasks';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../tasks', () => ({
  ...jest.requireActual('../tasks'),
  listTasks: jest.fn(), getTask: jest.fn(), listTaskEvents: jest.fn(), createTask: jest.fn(), updateTask: jest.fn(),
  changeTaskStatus: jest.fn(), deleteTask: jest.fn(), createTaskRequestId: jest.fn(),
}));
jest.mock('../repeat', () => ({ ...jest.requireActual('../repeat'), fillTaskOccurrences: jest.fn(), setTaskRepeat: jest.fn() }));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholdMembers: jest.fn() }));
jest.mock('@/features/household/MemberNames', () => ({ ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: jest.fn() }));
jest.mock('@/features/items/items', () => ({ ...jest.requireActual('@/features/items/items'), listItems: jest.fn() }));
jest.mock('@/features/stickers/stickers', () => ({ ...jest.requireActual('@/features/stickers/stickers'), getStickerBook: jest.fn() }));
jest.mock('@/features/thanks/thanks', () => ({
  ...jest.requireActual('@/features/thanks/thanks'), listTaskThanks: jest.fn(), sendTaskThanks: jest.fn(), createThanksRequestId: jest.fn(),
}));

const today = householdToday();
const member = (user_id: string, role: HouseholdMember['role'], joined_at: string): HouseholdMember => ({ household_id: 'home', user_id, role, joined_at });
const members = [member('other-account-id', 'ADMIN', '2026-01-01T00:00:00Z'), member('me-account', 'MEMBER', '2026-02-01T00:00:00Z')];
const summary = (id: string, title: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  occurrence_id: id, task_id: `task-${id}`, title, priority: 'NORMAL', due_date: today, due_time: null, status: 'READY', overdue: false,
  assignees: ['me-account'], item_id: null, version: 1, updated_at: '2026-12-11T00:00:00Z', total_count: 2, step_count: 0, done_step_count: 0, repeating: false, ...extra,
});
const task = (extra: Partial<Task> = {}): Task => ({
  occurrence_id: 'occ', task_id: 'task-occ', title: '분리수거', priority: 'NORMAL', due_date: '2026-12-11', due_time: null, status: 'READY',
  overdue: false, assignees: ['me-account'], item_id: null, version: 1, updated_at: '2026-12-11T00:00:00Z', description: null, notify: true,
  item_name: null, started_at: null, started_by: null, completed_at: null, completed_by: null, created_by: 'me-account',
  created_at: '2026-12-11T00:00:00Z', step_count: 0, done_step_count: 0, repeating: false, repeat: null, ...extra,
});
// The server's lists by state (S24-F: what is to do is read as what waits and what was started).
const listed = (rows: TaskSummary[]) => jest.mocked(listTasks).mockImplementation(async ({ filters }) => {
  const shown = rows.filter((row) => (filters.status === 'ALL' ? true : filters.status === 'OVERDUE' ? row.overdue : row.status === filters.status));
  return { rows: shown.map((row) => ({ ...row, total_count: shown.length })), next: null };
});
const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const show = (element: ReactElement) => render(wrap(element));
// TSK-003 as its route shows it: `refreshSignal` grows each time the screen is shown again.
const detail = (refreshSignal: number) => wrap(<TaskDetail householdId="home" occurrenceId="occ" refreshSignal={refreshSignal}
  onEdit={jest.fn()} onSteps={jest.fn()} onOpenItem={jest.fn()} onRepeat={jest.fn()} onClose={jest.fn()} />);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createTaskRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(listHouseholdMembers).mockResolvedValue(members);
  // No nicknames unless a test sets them, as before S18.
  jest.mocked(useMemberNames).mockReturnValue(new Map());
  jest.mocked(listTaskEvents).mockResolvedValue([]);
  jest.mocked(fillTaskOccurrences).mockResolvedValue({ household_id: 'home', through: '2027-03-11', generated: 0 });
  // No hearts to read unless a test sets them: completion messages stay as they were before S21-C.
  jest.mocked(getStickerBook).mockRejectedValue(new Error('offline'));
  // No thanks to read unless a test sets them: a finished task looks as it did before S23-D.
  jest.mocked(listTaskThanks).mockRejectedValue(new Error('offline'));
  jest.mocked(createThanksRequestId).mockReturnValue('thanks-request');
});
// Synthetic hearts after one completion: 3 of today's 10.
const hearts = parseStickerBook({ hearts: 7, today: 3, daily_limit: 10, stickers: [] });
afterEach(() => { jest.restoreAllMocks(); });

test('TSK-001 lists in due order with status and assignees, and filters by view, period, status, assignee and keyword', async () => {
  const onOpen = jest.fn();
  const onAdd = jest.fn();
  listed([
    summary('a', '분리수거', { due_time: '09:30:00', assignees: ['me-account', 'other-account-id'], overdue: true }),
    summary('b', '화분 물 주기', { status: 'IN_PROGRESS', due_date: null, assignees: ['other-account-id'] }),
  ]);
  await show(<TaskList householdId="home" onOpen={onOpen} onAdd={onAdd} onOpenStarter={jest.fn()} />);
  expect(await screen.findByRole('button', { name: '분리수거, 오늘 09:30 · 기한 지남 · 담당 나 외 1명' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '화분 물 주기, 기한 없음 · 진행 중 · 담당 구성원 other-ac' })).toBeTruthy();
  expect(screen.getByText('전체 · 할 것 2개')).toBeTruthy();
  // S21-F: each row shows its assignees' faces, as decoration beside the names.
  expect(screen.getAllByTestId('assignee-faces', { includeHiddenElements: true })).toHaveLength(2);
  expect(jest.mocked(listTasks).mock.calls.map(([input]) => input)).toEqual((['READY', 'IN_PROGRESS'] as const)
    .map((status) => ({ householdId: 'home', filters: { ...defaultTaskFilters, status }, after: null })));

  await fireEvent.press(screen.getByRole('radio', { name: '내 집안일' }));
  expect(screen.queryByLabelText('집안일 검색')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '검색·필터' }));
  await fireEvent.press(screen.getByRole('radio', { name: '오늘' }));
  expect(screen.getByText('오늘·7일 안에는 지난 집안일도 보여요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '기한 지남' }));
  // What is done is behind the family, not a state of what is to do (S24-F).
  expect(within(screen.getByLabelText('상태')).getAllByRole('radio').map((choice) => choice.props.accessibilityLabel)).toEqual(['모든 상태', '예정', '진행 중', '기한 지남']);
  const assigneeChoices = (await screen.findAllByRole('radio')).map((choice) => choice.props.accessibilityLabel);
  expect(assigneeChoices.slice(-3)).toEqual(['모든 담당자', '나', '구성원 other-ac']);
  await fireEvent.press(screen.getByRole('radio', { name: '구성원 other-ac' }));
  await fireEvent.changeText(screen.getByLabelText('집안일 검색'), ' 분리 ');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  const narrowed = { view: 'MY', period: 'TODAY', status: 'OVERDUE', assignee: 'other-account-id', query: '분리' };
  await waitFor(() => expect(listTasks).toHaveBeenLastCalledWith({ householdId: 'home', filters: narrowed, after: null }));
  expect(await screen.findByText("내 집안일 · 오늘 · 기한 지남 · 담당 구성원 other-ac · '분리' 검색 · 할 것 1개")).toBeTruthy();

  // Folded away, what is in effect is still said and can be cleared.
  await fireEvent.press(screen.getByRole('button', { name: '검색·필터 닫기' }));
  expect(screen.queryByLabelText('집안일 검색')).toBeNull();
  expect(screen.getByText(/ · '분리' 검색 · 할 것 1개$/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '검색·필터' }));
  expect(screen.getByLabelText('집안일 검색').props.value).toBe(' 분리 ');
  await fireEvent.press(screen.getByRole('button', { name: '검색·필터 초기화' }));
  await waitFor(() => expect(listTasks).toHaveBeenLastCalledWith({ householdId: 'home', filters: { ...defaultTaskFilters, view: 'MY', status: 'IN_PROGRESS' }, after: null }));
  expect(screen.getByLabelText('집안일 검색').props.value).toBe('');
  await fireEvent.press(await screen.findByRole('button', { name: '분리수거, 오늘 09:30 · 기한 지남 · 담당 나 외 1명' }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ occurrence_id: 'a' }));
  await fireEvent.press(screen.getByRole('button', { name: '집안일 추가' }));
  expect(onAdd).toHaveBeenCalled();
});

test('S24-A the tasks tab starts with the quick line: a name typed there is my task for today and the list is read again', async () => {
  jest.mocked(listTasks).mockResolvedValue({ rows: [summary('a', '분리수거')], next: null });
  jest.mocked(createTask).mockResolvedValue({ household_id: 'home', task_id: 't-new', occurrence_id: 'o-new', version: 1 });
  await show(<TaskList householdId="home" onOpen={jest.fn()} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  await screen.findByRole('button', { name: /^분리수거, / });
  // Above the button to the full form.
  expect(screen.getAllByRole('button').slice(0, 2)).toEqual([screen.getByRole('button', { name: '오늘 내 집안일로 추가' }), screen.getByRole('button', { name: '집안일 추가' })]);
  jest.mocked(listTasks).mockResolvedValue({ rows: [summary('a', '분리수거'), summary('n', '우유 사기')], next: null });
  await fireEvent.changeText(screen.getByLabelText('오늘 내 집안일 빠르게 추가'), '우유 사기');
  await fireEvent.press(screen.getByRole('button', { name: '오늘 내 집안일로 추가' }));
  expect(await screen.findByText('오늘 내 집안일에 추가했어요: 우유 사기')).toBeTruthy();
  expect(await screen.findByRole('button', { name: /^우유 사기, 오늘 · / })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^분리수거, / })).toBeTruthy();
  expect(jest.mocked(createTask).mock.calls).toEqual([[expect.objectContaining({ householdId: 'home', title: '우유 사기', dueDate: today, assignees: ['me-account'] }), 'request-1']]);
  expect(listTasks).toHaveBeenCalledTimes(4);
});

test('TSK-001 explains empty views and pages on', async () => {
  jest.mocked(listTasks).mockImplementation(async ({ filters, after }) => {
    if (filters.view === 'SHARED' || filters.status === 'IN_PROGRESS') return { rows: [], next: null };
    return after
      ? { rows: [summary('b', '다음 장', { total_count: 51 })], next: null }
      : { rows: [summary('a', '첫 장', { total_count: 51 })], next: { dueDate: today, dueTime: '24:00', id: 'a' } };
  });
  await show(<TaskList householdId="home" onOpen={jest.fn()} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  // S24-I: what is not read yet counts too.
  expect(await screen.findByText('전체 · 할 것 51개')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '더 보기' }));
  expect(await screen.findByRole('button', { name: /^다음 장, / })).toBeTruthy();
  expect(screen.getByText('전체 · 할 것 51개')).toBeTruthy();
  expect(listTasks).toHaveBeenLastCalledWith({ householdId: 'home', filters: { ...defaultTaskFilters, status: 'READY' }, after: { dueDate: today, dueTime: '24:00', id: 'a' } });
  await fireEvent.press(screen.getByRole('radio', { name: '공동 집안일' }));
  expect(await screen.findByText('함께 맡은 집안일이 없어요.')).toBeTruthy();
});

test('S24-F what is to do stands under its day, each with a checkbox (S24-H); 지난 일 has one for passing over too; started ones are among them', async () => {
  const [yesterday, tomorrow] = [addDays(today, -1), addDays(today, 1)];
  listed([
    summary('late', '화장실 청소', { due_date: yesterday, overdue: true }), summary('steps', '대청소', { due_date: yesterday, overdue: true, step_count: 2 }),
    summary('t', '설거지', { due_time: '19:00:00' }), summary('n', '분리수거', { due_date: tomorrow }), summary('u', '사진 정리', { due_date: null }),
    // Started: read apart, and in its own place all the same.
    summary('s', '빨래', { due_time: '08:00:00', status: 'IN_PROGRESS' }),
  ]);
  await show(<TaskList householdId="home" onOpen={jest.fn()} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  expect((await screen.findAllByRole('header')).map((header) => header.props.children)).toEqual(['지난 일', '오늘', '앞으로', '기한 없음']);
  expect(screen.getByText("했으면 체크하고, 안 했으면 '이번엔 넘어가기'를 체크해 주세요.")).toBeTruthy();
  const names = [...screen.getAllByRole(/^(button|checkbox)$/ as never)].map((entry) => String(entry.props.accessibilityLabel ?? ''));
  expect(names.slice(names.indexOf('화장실 청소 했어요'))).toEqual([
    '화장실 청소 했어요', '화장실 청소, 어제 · 기한 지남 · 담당 나', '화장실 청소 이번엔 넘어가기',
    // With steps it is finished from its detail; passing it over is still answered here.
    '대청소, 어제 · 기한 지남 · 단계 0/2 · 담당 나', '대청소 이번엔 넘어가기',
    '빨래 했어요', '빨래, 오늘 08:00 · 진행 중 · 담당 나', '설거지 했어요', '설거지, 오늘 19:00 · 담당 나',
    '분리수거 했어요', '분리수거, 내일 · 담당 나', '사진 정리 했어요', '사진 정리, 기한 없음 · 담당 나',
  ]);
  // Nothing is checked, and nothing says 완료, before it is.
  expect(screen.queryAllByRole('checkbox', { checked: true })).toEqual([]);
  expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(7);
  expect(screen.queryByText('완료')).toBeNull();
  expect(screen.getByText('전체 · 할 것 6개')).toBeTruthy();
});

test('S24-I a repeating chore is a line of today and one line of what repeats, which opens its next turn and has no checkbox', async () => {
  const onOpen = jest.fn();
  const daily = { task_id: 'dishes', repeating: true, rhythm: { frequency: 'DAILY' as const, interval: 1, weekdays: null, day_of_month: null, end_date: null } };
  const [tomorrow, later] = [addDays(today, 1), addDays(today, 2)];
  listed([
    summary('d0', '설거지', daily), summary('d1', '설거지', { ...daily, due_date: tomorrow }), summary('m', '장보기', { due_date: later }),
    // As a server before migration 47 gives it: every day of the week, and no rhythm.
    ...[1, 2, 3].map((days) => summary(`t${days}`, '분리수거', { task_id: 'trash', repeating: true, due_date: addDays(today, days) })),
  ]);
  jest.mocked(changeTaskStatus).mockResolvedValue({ status: 'DONE', version: 2 } as never);
  await show(<TaskList householdId="home" onOpen={onOpen} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  expect((await screen.findAllByRole('header')).map((header) => header.props.children)).toEqual(['오늘', '앞으로', '반복하는 집안일']);
  expect(screen.getAllByRole('button', { name: /^(설거지|분리수거|장보기), / }).map((row) => row.props.accessibilityLabel)).toEqual([
    '설거지, 오늘 · 반복 · 담당 나', `장보기, ${formatDue(later, null)} · 담당 나`, '설거지, 매일 · 다음 내일 · 담당 나', '분리수거, 반복 · 다음 내일 · 담당 나',
  ]);
  expect(screen.getAllByRole('checkbox').map((entry) => entry.props.accessibilityLabel)).toEqual(['설거지 했어요', '장보기 했어요']);
  // Counted as listed, before and after today's is checked off.
  expect(screen.getByText('전체 · 할 것 4개')).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: '설거지 했어요' }));
  expect(await screen.findByText('전체 · 할 것 3개')).toBeTruthy();
  expect(screen.getByRole('button', { name: '설거지, 매일 · 다음 내일 · 담당 나' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '분리수거, 반복 · 다음 내일 · 담당 나' }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ occurrence_id: 't1' }));
});

test('S24-F pages of what was started are all read, and one started between the two reads shows once, as started', async () => {
  jest.mocked(listTasks).mockImplementation(async ({ filters, after }) => {
    if (filters.status === 'READY') return { rows: [summary('a', '분리수거', { total_count: 3 }), summary('b', '빨래', { total_count: 3 }), summary('c', '설거지', { total_count: 3 })], next: null };
    return after ? { rows: [summary('d', '다림질', { status: 'IN_PROGRESS', total_count: 2 })], next: null }
      : { rows: [summary('a', '분리수거', { status: 'IN_PROGRESS', version: 2, total_count: 2 })], next: { dueDate: today, dueTime: '24:00', id: 'a' } };
  });
  await show(<TaskList householdId="home" onOpen={jest.fn()} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  expect(await screen.findByRole('button', { name: '분리수거, 오늘 · 진행 중 · 담당 나' })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^분리수거, / })).toHaveLength(1);
  expect(screen.getByRole('button', { name: /^다림질, / })).toBeTruthy();
  // The state asked for is one read.
  await fireEvent.press(screen.getByRole('button', { name: '검색·필터' }));
  jest.mocked(listTasks).mockClear();
  await fireEvent.press(screen.getByRole('radio', { name: '예정' }));
  await waitFor(() => expect(jest.mocked(listTasks).mock.calls.map(([input]) => input.filters.status)).toEqual(['READY']));
  expect(await screen.findByText('전체 · 예정 · 할 것 3개')).toBeTruthy();
});

const box = (name: string, checked: boolean) => screen.getByRole('checkbox', { name, checked });

test('TSK001_BTN_Complete checks a chore off once, in its own place, and unchecking takes it back; the list is not read again', async () => {
  const onOpen = jest.fn();
  listed([summary('a', '분리수거'), summary('b', '설거지')]);
  jest.mocked(getStickerBook).mockResolvedValue(hearts);
  let finish: (value: never) => void = () => undefined;
  jest.mocked(changeTaskStatus).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await show(<TaskList householdId="home" onOpen={onOpen} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  await fireEvent.press(await screen.findByRole('checkbox', { name: '분리수거 했어요', checked: false }));
  // S24-H: checked at once, before the server answers, and a second press sends nothing.
  await fireEvent.press(box('분리수거 했어요', true));
  expect(box('분리수거 했어요', true)).toBeDisabled();
  expect(box('설거지 했어요', false)).toBeDisabled();
  expect(screen.queryByText(/완료했어요/)).toBeNull();
  expect(jest.mocked(changeTaskStatus).mock.calls).toEqual([[{ householdId: 'home', occurrenceId: 'a', action: 'COMPLETE' }, 'request-1']]);
  const reads = jest.mocked(listTasks).mock.calls.length;
  await act(async () => { finish({ status: 'DONE', version: 2 } as never); });
  // S21-C: the family hearts are added once the book is read after the completion.
  expect(await screen.findByText('완료했어요. 가족 하트 +1 (오늘 3/10).')).toBeTruthy();
  expect(getStickerBook).toHaveBeenCalledWith('home');
  // It stays where it was, crossed out, and still opens.
  expect(box('분리수거 했어요', true)).toBeEnabled();
  expect(StyleSheet.flatten(screen.getByText('분리수거').props.style).textDecorationLine).toBe('line-through');
  expect(StyleSheet.flatten(screen.getByText('설거지').props.style).textDecorationLine).toBeUndefined();
  await fireEvent.press(screen.getByRole('button', { name: '분리수거, 오늘 · 완료 · 담당 나' }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ occurrence_id: 'a' }));
  expect(screen.getByText('전체 · 할 것 1개')).toBeTruthy();
  expect(listTasks).toHaveBeenCalledTimes(reads);
  // There is no button for taking it back: the box is it.
  expect(screen.queryByRole('button', { name: /되돌리기/ })).toBeNull();

  // Unchecking that fails says so in the same place, and the box is checked again.
  let fail: (reason: Error) => void = () => undefined;
  jest.mocked(changeTaskStatus).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; })).mockResolvedValueOnce({ status: 'READY', version: 3 } as never);
  await fireEvent.press(box('분리수거 했어요', true));
  // While it is on the way the row no longer says it is done.
  expect(box('분리수거 했어요', false)).toBeDisabled();
  expect(screen.queryByText(/완료했어요/)).toBeNull();
  await act(async () => { fail(new Error('Network request failed')); });
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  expect(box('분리수거 했어요', true)).toBeEnabled();
  expect(screen.getByText(/^완료했어요\./)).toBeTruthy();
  expect(screen.getByText('전체 · 할 것 1개')).toBeTruthy();
  await fireEvent.press(box('분리수거 했어요', true));
  expect(await screen.findByRole('button', { name: '분리수거, 오늘 · 담당 나' })).toBeTruthy();
  expect(box('분리수거 했어요', false)).toBeEnabled();
  expect(screen.queryByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeNull();
  expect(jest.mocked(changeTaskStatus).mock.calls.slice(1)).toEqual(Array(2).fill([{ householdId: 'home', occurrenceId: 'a', action: 'REOPEN' }, 'request-2']));
  expect(screen.queryByText(/완료했어요/)).toBeNull();
  expect(StyleSheet.flatten(screen.getByText('분리수거').props.style).textDecorationLine).toBeUndefined();
  expect(screen.getByText('전체 · 할 것 2개')).toBeTruthy();

  // Checked once more it is a new request, not the first one again.
  jest.mocked(changeTaskStatus).mockResolvedValueOnce({ status: 'DONE', version: 4 } as never);
  await fireEvent.press(box('분리수거 했어요', false));
  expect(await screen.findByText(/^완료했어요\./)).toBeTruthy();
  expect(jest.mocked(changeTaskStatus).mock.calls.at(-1)).toEqual([{ householdId: 'home', occurrenceId: 'a', action: 'COMPLETE' }, 'request-3']);
});

test('S24-H 이번엔 넘어가기 is a checkbox too: no hearts, a failure unchecks it and is sent again as the same request, and it can be unchecked or done after all', async () => {
  const late = { due_date: addDays(today, -1), overdue: true };
  listed([summary('a', '분리수거', late), summary('b', '설거지', late)]);
  jest.mocked(getStickerBook).mockResolvedValue(hearts);
  jest.mocked(changeTaskStatus).mockRejectedValueOnce(new Error('Network request failed'))
    // A server before migration 46 takes the action for a wrong value.
    .mockRejectedValueOnce({ code: '22023', message: 'VALIDATION_ERROR' }).mockResolvedValueOnce({ status: 'SKIPPED', version: 2 } as never);
  await show(<TaskList householdId="home" onOpen={jest.fn()} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  const pass = '분리수거 이번엔 넘어가기';
  await screen.findByRole('checkbox', { name: pass, checked: false });
  const reads = jest.mocked(listTasks).mock.calls.length;
  await fireEvent.press(box(pass, false));
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(box(pass, false));
  expect(await screen.findByText("'이번엔 넘어가기'는 서버 업데이트 뒤에 쓸 수 있어요.")).toBeTruthy();
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  await fireEvent.press(box(pass, false));
  expect(await screen.findByText('이번엔 넘어갔어요.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(box(pass, true)).toBeEnabled();
  // Passed over is not done: not checked off, not crossed out, and no longer behind.
  expect(box('분리수거 했어요', false)).toBeEnabled();
  expect(screen.getByRole('button', { name: '분리수거, 어제 · 넘어감 · 담당 나' })).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByText('분리수거').props.style).textDecorationLine).toBeUndefined();
  expect(screen.getByText('전체 · 할 것 1개')).toBeTruthy();
  expect(jest.mocked(changeTaskStatus).mock.calls).toEqual(Array(3).fill([{ householdId: 'home', occurrenceId: 'a', action: 'SKIP' }, 'request-1']));
  expect(getStickerBook).not.toHaveBeenCalled();
  expect(listTasks).toHaveBeenCalledTimes(reads);
  // The other one is still asked about.
  expect(box('설거지 이번엔 넘어가기', false)).toBeEnabled();

  // Unchecked, it is to do again.
  jest.mocked(changeTaskStatus).mockResolvedValueOnce({ status: 'READY', version: 3 } as never).mockResolvedValueOnce({ status: 'SKIPPED', version: 4 } as never)
    .mockResolvedValueOnce({ status: 'DONE', version: 5 } as never);
  await fireEvent.press(box(pass, true));
  expect(await screen.findByRole('button', { name: '분리수거, 어제 · 기한 지남 · 담당 나' })).toBeTruthy();
  expect(screen.queryByText('이번엔 넘어갔어요.')).toBeNull();
  // Passed over and then done after all: the box for passing over goes.
  await fireEvent.press(box(pass, false));
  await screen.findByText('이번엔 넘어갔어요.');
  await fireEvent.press(box('분리수거 했어요', false));
  expect(await screen.findByText('완료했어요. 가족 하트 +1 (오늘 3/10).')).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: pass })).toBeNull();
  expect(jest.mocked(changeTaskStatus).mock.calls.slice(3).map(([input]) => input.action)).toEqual(['REOPEN', 'SKIP', 'COMPLETE']);
});

test('S24-F an answer somebody else gave first is told and the list read again; one taken back elsewhere shows as it is now', async () => {
  let rows = [summary('a', '분리수거'), summary('b', '설거지')];
  jest.mocked(listTasks).mockImplementation(async ({ filters }) => ({ rows: rows.filter((row) => row.status === filters.status), next: null }));
  jest.mocked(changeTaskStatus).mockImplementationOnce(async () => { rows = [rows[1]]; throw { code: 'PT409', message: 'ALREADY_DONE' }; });
  const element = (signal: number) => wrap(<TaskList householdId="home" refreshSignal={signal} onOpen={jest.fn()} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  const view = await render(element(0));
  await fireEvent.press(await screen.findByRole('checkbox', { name: '분리수거 했어요' }));
  expect(await screen.findByText('이미 완료된 집안일이에요. 최신 상태를 확인해 주세요.')).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('button', { name: /^분리수거, / })).toBeNull());

  jest.mocked(changeTaskStatus).mockResolvedValueOnce({ status: 'DONE', version: 2 } as never);
  await fireEvent.press(await screen.findByRole('checkbox', { name: '설거지 했어요' }));
  expect(await screen.findByText('완료했어요.')).toBeTruthy();
  rows = [{ ...rows[0], version: 3 }];
  await view.rerender(element(1));
  expect(await screen.findByRole('button', { name: '설거지, 오늘 · 담당 나' })).toBeTruthy();
  expect(box('설거지 했어요', false)).toBeEnabled();
  expect(screen.queryByText('완료했어요.')).toBeNull();
  // Checked again it is a new request: the first one's receipt would say done without doing it.
  jest.mocked(changeTaskStatus).mockResolvedValueOnce({ status: 'DONE', version: 4 } as never);
  await fireEvent.press(box('설거지 했어요', false));
  expect(await screen.findByText('완료했어요.')).toBeTruthy();
  const ids = jest.mocked(changeTaskStatus).mock.calls.filter(([input]) => input.occurrenceId === 'b').map(([, id]) => id);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
});

test('TSK-002 starts due today with me assigned, requires a title and an assignee, and retries with the same request', async () => {
  const onSaved = jest.fn();
  jest.mocked(createTask).mockRejectedValueOnce(new Error('Network request failed'))
    .mockResolvedValueOnce({ household_id: 'home', task_id: 'task-new', occurrence_id: 'occ-new', version: 1 });
  await show(<TaskForm householdId="home" onSaved={onSaved} onCancel={jest.fn()} />);
  expect((await screen.findByLabelText('기한 (선택, 예: 2026-03-01)')).props.value).toBe(today);
  const me = await screen.findByRole('checkbox', { name: '나', checked: true });
  expect(screen.getByRole('checkbox', { name: '구성원 other-ac', checked: false })).toBeTruthy();
  await fireEvent.press(me);
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(screen.getByText('집안일 이름은 1~100자로 입력해 주세요.')).toBeTruthy();
  expect(screen.getByText('담당자를 1명 이상 선택해 주세요.')).toBeTruthy();
  expect(createTask).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText('집안일 이름'), '분리수거');
  await fireEvent.press(screen.getByRole('checkbox', { name: '나' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '구성원 other-ac' }));
  // S23-A: quick days and times fill the fields; the day goes back to today for the save below.
  await fireEvent.press(screen.getByRole('button', { name: '기한: 내일' }));
  expect(screen.getByLabelText('기한 (선택, 예: 2026-03-01)').props.value).toBe(addDays(today, 1));
  await fireEvent.press(screen.getByRole('button', { name: '기한: 오늘' }));
  await fireEvent.press(screen.getByRole('button', { name: '시간: 오후 6시' }));
  expect(screen.getByLabelText('시간 (선택, 예: 09:30)').props.value).toBe('18:00');
  await fireEvent.changeText(screen.getByLabelText('시간 (선택, 예: 09:30)'), '7:30');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(screen.getByText('시간은 09:30처럼 00:00~23:59로 입력해 주세요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('시간 (선택, 예: 09:30)'), '07:30');
  await fireEvent.press(screen.getByRole('radio', { name: '높음' }));
  await fireEvent.press(screen.getByRole('radio', { name: '받지 않기' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('occ-new'));
  const sent = {
    householdId: 'home', title: '분리수거', description: '', priority: 'HIGH', dueDate: today, dueTime: '07:30',
    assignees: ['me-account', 'other-account-id'], item: null, notify: false, picture: null,
  };
  expect(jest.mocked(createTask).mock.calls).toEqual([[sent, 'request-1'], [sent, 'request-1']]);
});

test('TSK-002 links an item from the item list, unlinks it, and asks before discarding', async () => {
  const purifier: ItemSummary = {
    id: 'purifier', location_id: 'living', name: '공기청정기', category: 'APPLIANCE', quantity: 1, tags: [], version: 1,
    updated_at: '2026-12-11T00:00:00Z', location_path: [{ id: 'living', name: '거실' }], total_count: 1,
  };
  jest.mocked(listItems).mockResolvedValue({ rows: [purifier], next: null });
  const onCancel = jest.fn();
  await show(<TaskForm householdId="home" onSaved={jest.fn()} onCancel={onCancel} />);
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '필터 교체');
  expect(screen.getByText('관련 물건 없음')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '관련 물건 선택 (선택)' }));
  expect(await screen.findByRole('header', { name: '물건 선택' })).toBeTruthy();
  await fireEvent.press(await screen.findByRole('button', { name: /^공기청정기, / }));
  expect(await screen.findByText('관련 물건: 공기청정기')).toBeTruthy();
  expect(screen.getByLabelText('집안일 이름').props.value).toBe('필터 교체');
  await fireEvent.press(screen.getByRole('button', { name: '물건 연결 해제' }));
  expect(screen.getByText('관련 물건 없음')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(screen.getByRole('header', { name: '작성 중인 내용을 버릴까요?' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '계속 작성' }));
  expect(onCancel).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  await fireEvent.press(screen.getByRole('button', { name: '버리고 나가기' }));
  expect(onCancel).toHaveBeenCalled();
});

test('TSK-002 shows a member who left as departed once the server refuses them', async () => {
  jest.mocked(listHouseholdMembers).mockResolvedValueOnce(members).mockResolvedValue([members[1]]);
  jest.mocked(createTask).mockRejectedValueOnce({ code: '22023', message: 'ASSIGNEE_NOT_MEMBER' });
  await show(<TaskForm householdId="home" onSaved={jest.fn()} onCancel={jest.fn()} />);
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '분리수거');
  await fireEvent.press(await screen.findByRole('checkbox', { name: '구성원 other-ac' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('선택한 담당자 중 지금 가족 구성원이 아닌 사람이 있어요. 담당자를 다시 골라 주세요.')).toBeTruthy();
  const departed = await screen.findByRole('checkbox', { name: '구성원 other-ac (가족 공간에서 나감)', checked: true });
  await fireEvent.press(departed);
  expect(screen.queryByRole('checkbox', { name: '구성원 other-ac (가족 공간에서 나감)' })).toBeNull();
  expect(listHouseholdMembers).toHaveBeenCalledTimes(2);
});

test('TSK-002 edit sends the stored version and requires reloading after a conflict', async () => {
  const onReload = jest.fn();
  jest.mocked(updateTask).mockRejectedValueOnce({ code: 'PT409', message: 'TASK_CHANGED' });
  await show(<TaskForm householdId="home" task={task({ version: 3, due_time: '09:30:00', description: '화요일', assignees: ['me-account', 'other-account-id'] })}
    onSaved={jest.fn()} onCancel={jest.fn()} onReload={onReload} />);
  expect((await screen.findByLabelText('집안일 이름')).props.value).toBe('분리수거');
  expect(screen.getByLabelText('시간 (선택, 예: 09:30)').props.value).toBe('09:30');
  expect(screen.getByLabelText('설명 (선택)').props.value).toBe('화요일');
  await fireEvent.press(await screen.findByRole('checkbox', { name: '구성원 other-ac', checked: true }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('다른 가족이 먼저 이 집안일을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(updateTask).toHaveBeenCalledWith(expect.objectContaining({ occurrenceId: 'occ', expectedVersion: 3, assignees: ['me-account'] }), 'request-1');
  expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: '최신 내용 다시 불러오기' }));
  expect(onReload).toHaveBeenCalled();
});

test('TSK-003 shows status, due date, assignees and history, then starts, completes and reopens', async () => {
  let current = task({
    due_date: today, due_time: '09:30:00', assignees: ['me-account', 'other-account-id'], description: '화요일 밤',
    item_id: 'purifier', item_name: '공기청정기',
  });
  jest.mocked(getTask).mockImplementation(async () => current);
  jest.mocked(listTaskEvents).mockResolvedValue([
    { id: 2, actor_id: 'other-account-id', kind: 'UPDATED', detail: { fields: ['due'] }, created_at: '2026-12-11T00:30:00Z' },
    { id: 1, actor_id: 'me-account', kind: 'CREATED', detail: {}, created_at: '2026-12-11T00:00:00Z' },
  ]);
  jest.mocked(changeTaskStatus).mockImplementation(async ({ action }) => {
    const status = action === 'START' ? 'IN_PROGRESS' : action === 'COMPLETE' ? 'DONE' : 'IN_PROGRESS';
    current = {
      ...current, status, version: current.version + 1,
      started_at: action === 'START' ? '2026-12-11T00:40:00Z' : current.started_at, started_by: action === 'START' ? 'me-account' : current.started_by,
      completed_at: status === 'DONE' ? '2026-12-11T01:00:00Z' : null, completed_by: status === 'DONE' ? 'me-account' : null,
    };
    return { household_id: 'home', occurrence_id: 'occ', status, version: current.version };
  });
  const onOpenItem = jest.fn();
  await show(<TaskDetail householdId="home" occurrenceId="occ" onEdit={jest.fn()} onSteps={jest.fn()} onOpenItem={onOpenItem} onRepeat={jest.fn()} onClose={jest.fn()} />);
  expect(await screen.findByRole('header', { name: '분리수거' })).toBeTruthy();
  for (const text of ['상태: 예정', '기한: 오늘 09:30', '우선순위: 보통', '진행률: 단계 없음', '담당: 나, 구성원 other-ac', '화요일 밤']) expect(screen.getByText(text)).toBeTruthy();
  // S22-G-B: the same words as the form's hint.
  expect(screen.getByText('알림: 받기 (기한 시각, 없으면 오전 9시)')).toBeTruthy();
  // S21-F: the assignee line has their faces beside it, hidden from screen readers.
  expect(screen.getByTestId('assignee-faces', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByTestId('assignee-faces')).toBeNull();
  expect(await screen.findByText('수정 (기한) · 구성원 other-ac · 12월 11일 09:30')).toBeTruthy();
  expect(screen.getByText('등록 · 나 · 12월 11일 09:00')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '관련 물건: 공기청정기' }));
  expect(onOpenItem).toHaveBeenCalledWith('purifier');
  expect(screen.queryByRole('button', { name: '완료 취소' })).toBeNull();

  let started: (value: never) => void = () => undefined;
  const settle = jest.mocked(changeTaskStatus).getMockImplementation()!;
  jest.mocked(changeTaskStatus).mockImplementationOnce((input, request) => new Promise((resolve) => {
    started = () => resolve(settle(input, request));
  }));
  await fireEvent.press(screen.getByRole('button', { name: '시작' }));
  expect(screen.getByRole('button', { name: '시작하는 중…' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '완료' })).toBeDisabled();
  started(undefined as never);
  expect(await screen.findByText('상태: 진행 중')).toBeTruthy();
  expect(screen.getByText("'분리수거'을(를) 시작했어요.")).toBeTruthy();
  expect(screen.getByText('시작: 12월 11일 09:40 · 나')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '시작' })).toBeNull();
  jest.mocked(getStickerBook).mockResolvedValue(hearts);
  await fireEvent.press(screen.getByRole('button', { name: '완료' }));
  expect(await screen.findByText('상태: 완료')).toBeTruthy();
  expect(screen.getByText('완료: 12월 11일 10:00 · 나')).toBeTruthy();
  expect(await screen.findByText("'분리수거'을(를) 완료했어요. 가족 하트 +1 (오늘 3/10).")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '완료 취소' }));
  expect(await screen.findByText('상태: 진행 중')).toBeTruthy();
  // Only completing reads the hearts; starting and reopening do not.
  expect(screen.getByText("'분리수거'을(를) 완료를 취소했어요.")).toBeTruthy();
  expect(getStickerBook).toHaveBeenCalledTimes(1);
  expect(jest.mocked(changeTaskStatus).mock.calls.map(([input, request]) => [input.action, request]))
    .toEqual([['START', 'request-1'], ['COMPLETE', 'request-2'], ['REOPEN', 'request-3']]);
  expect(jest.mocked(listTaskEvents).mock.calls.length).toBeGreaterThanOrEqual(4);
});

test('S24-F TSK-003 a chore behind its day can be passed over; from there it was done after all, or is to do again', async () => {
  let current = task({ due_date: addDays(today, -1), overdue: true });
  jest.mocked(getTask).mockImplementation(async () => current);
  jest.mocked(getStickerBook).mockResolvedValue(hearts);
  jest.mocked(changeTaskStatus).mockImplementation(async ({ action }) => {
    const status = action === 'SKIP' ? 'SKIPPED' : action === 'COMPLETE' ? 'DONE' : 'READY';
    current = { ...current, status, overdue: status === 'READY', version: current.version + 1, completed_at: status === 'DONE' ? '2026-12-11T01:00:00Z' : null };
    return { household_id: 'home', occurrence_id: 'occ', status, version: current.version };
  });
  const view = await render(detail(0));
  await fireEvent.press(await screen.findByRole('button', { name: '이번엔 넘어가기' }));
  expect(await screen.findByText('상태: 넘어감')).toBeTruthy();
  expect(screen.getByText("'분리수거'을(를) 이번엔 넘겼어요.")).toBeTruthy();
  expect(screen.getByText("하지 않고 지나간 집안일이에요. 했다면 '사실 했어요'를 눌러 주세요.")).toBeTruthy();
  for (const gone of ['시작', '완료', '완료 취소', '이번엔 넘어가기']) expect(screen.queryByRole('button', { name: gone })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '다시 할 것으로' }));
  expect(await screen.findByText('상태: 예정 · 기한 지남')).toBeTruthy();
  expect(screen.getByText("'분리수거'을(를) 다시 할 것으로 옮겼어요.")).toBeTruthy();
  expect(getStickerBook).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '이번엔 넘어가기' }));
  await fireEvent.press(await screen.findByRole('button', { name: '사실 했어요' }));
  expect(await screen.findByText('상태: 완료')).toBeTruthy();
  expect(await screen.findByText("'분리수거'을(를) 한 일로 바꿨어요. 가족 하트 +1 (오늘 3/10).")).toBeTruthy();
  expect(jest.mocked(changeTaskStatus).mock.calls.map(([input]) => input.action)).toEqual(['SKIP', 'REOPEN', 'SKIP', 'COMPLETE']);
  await view.unmount();

  // Its next turn has come: it cannot be to do again, and an older server says when passing over comes.
  current = task({ status: 'SKIPPED' });
  jest.mocked(changeTaskStatus).mockRejectedValueOnce({ code: 'PT409', message: 'NEXT_TURN_CAME' }).mockRejectedValueOnce({ code: '22023', message: 'VALIDATION_ERROR' });
  const again = await render(detail(0));
  await fireEvent.press(await screen.findByRole('button', { name: '다시 할 것으로' }));
  expect(await screen.findByText("다음 차례가 이미 와서 할 것으로 되돌릴 수 없어요. 했다면 '사실 했어요'를 눌러 주세요.")).toBeTruthy();
  current = task({ due_date: addDays(today, -1), status: 'IN_PROGRESS' });
  await again.rerender(detail(1));
  await fireEvent.press(await screen.findByRole('button', { name: '이번엔 넘어가기' }));
  expect(await screen.findByText("'이번엔 넘어가기'는 서버 업데이트 뒤에 쓸 수 있어요.")).toBeTruthy();
  await again.unmount();

  // One for today, for later or for no day is not asked about yet.
  for (const due of [today, addDays(today, 1), null]) {
    current = task({ due_date: due });
    const shown = await render(detail(0));
    expect(await screen.findByRole('button', { name: '완료' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '이번엔 넘어가기' })).toBeNull();
    await shown.unmount();
  }
});

test('TSK-003 reports a completion made elsewhere, re-reads it, and leaves a task deleted elsewhere', async () => {
  let current = task();
  jest.mocked(getTask).mockImplementation(async () => current);
  jest.mocked(changeTaskStatus).mockImplementationOnce(async () => {
    current = { ...current, status: 'DONE', version: 2, completed_at: '2026-12-11T01:00:00Z', completed_by: 'other-account-id' };
    throw { code: 'PT409', message: 'ALREADY_DONE' };
  }).mockRejectedValueOnce({ code: 'PT404', message: 'NOT_FOUND' });
  const onClose = jest.fn();
  await show(<TaskDetail householdId="home" occurrenceId="occ" onEdit={jest.fn()} onSteps={jest.fn()} onOpenItem={jest.fn()} onRepeat={jest.fn()} onClose={onClose} />);
  await fireEvent.press(await screen.findByRole('button', { name: '완료' }));
  expect(await screen.findByText('이미 완료된 집안일이에요. 최신 상태를 확인해 주세요.')).toBeTruthy();
  expect(await screen.findByText('완료: 12월 11일 10:00 · 구성원 other-ac')).toBeTruthy();

  jest.mocked(getTask).mockRejectedValue({ code: 'PT404', message: 'NOT_FOUND' });
  await fireEvent.press(screen.getByRole('button', { name: '완료 취소' }));
  expect(await screen.findByText('집안일을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '집안일 목록으로' }));
  expect(onClose).toHaveBeenCalled();
});

test('S23-D TSK-003 a task someone else finished can be thanked from its detail; before it is finished nothing is asked, and 완료 취소 takes the thanks away', async () => {
  const doer = 'other-account-id';
  let current = task({ assignees: ['me-account', doer] });
  jest.mocked(getTask).mockImplementation(async () => current);
  let thanks: TaskThanks[] = [{ sender_id: 'mom-account-id', created_at: '2026-12-11T01:10:00Z' }];
  jest.mocked(listTaskThanks).mockImplementation(async () => thanks);
  const view = await render(detail(0));
  expect(await screen.findByText('상태: 예정')).toBeTruthy();
  // Not finished: there is nobody to thank, so the thanks are not read at all.
  expect(screen.queryByRole('header', { name: '고마워요' })).toBeNull();
  expect(listTaskThanks).not.toHaveBeenCalled();

  // Someone else finished it meanwhile, and the screen is shown again.
  current = { ...current, status: 'DONE', version: 2, completed_at: '2026-12-11T01:00:00Z', completed_by: doer };
  await view.rerender(detail(1));
  expect(await screen.findByText('고마워요를 보낸 가족: 구성원 mom-acco')).toBeTruthy();
  expect(screen.getByRole('header', { name: '고마워요' })).toBeTruthy();
  expect(jest.mocked(listTaskThanks).mock.calls).toEqual([['home', 'occ']]);
  jest.mocked(sendTaskThanks).mockImplementationOnce(async () => {
    thanks = [...thanks, { sender_id: 'me-account', created_at: '2026-12-11T01:20:00Z' }];
    return { household_id: 'home', occurrence_id: 'occ', recipient_id: doer, sent: true };
  });
  await fireEvent.press(screen.getByRole('button', { name: '구성원 other-ac님에게 고마워요 보내기' }));
  expect(await screen.findByText('구성원 other-ac님에게 고마워요를 보냈어요.')).toBeTruthy();
  expect(jest.mocked(sendTaskThanks).mock.calls).toEqual([[{ householdId: 'home', occurrenceId: 'occ' }, 'thanks-request']]);
  expect(await screen.findByText('고마워요를 보낸 가족: 나, 구성원 mom-acco')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /고마워요 보내기$/ })).toBeNull();
  // A thanks changes nothing about the task: it is not read again.
  expect(getTask).toHaveBeenCalledTimes(2);

  jest.mocked(changeTaskStatus).mockImplementationOnce(async () => {
    current = { ...current, status: 'IN_PROGRESS', version: 3, completed_at: null, completed_by: null };
    return { household_id: 'home', occurrence_id: 'occ', status: 'IN_PROGRESS', version: 3 };
  });
  await fireEvent.press(screen.getByRole('button', { name: '완료 취소' }));
  expect(await screen.findByText('상태: 진행 중')).toBeTruthy();
  expect(screen.queryByRole('header', { name: '고마워요' })).toBeNull();
  expect(screen.queryByText(/^고마워요를 보낸 가족/)).toBeNull();
});

test('S23-D TSK-003 a thanks the task outran is explained in the task\'s own card, and the task is read again', async () => {
  const doer = 'other-account-id';
  let current = task({ assignees: ['me-account', doer] });
  jest.mocked(getTask).mockImplementation(async () => current);
  jest.mocked(listTaskThanks).mockResolvedValue([]);
  jest.mocked(changeTaskStatus).mockImplementationOnce(async () => {
    current = { ...current, status: 'IN_PROGRESS', version: 2, started_at: '2026-12-11T00:40:00Z', started_by: 'me-account' };
    return { household_id: 'home', occurrence_id: 'occ', status: 'IN_PROGRESS', version: 2 };
  });
  const view = await render(detail(0));
  await fireEvent.press(await screen.findByRole('button', { name: '시작' }));
  expect(await screen.findByText("'분리수거'을(를) 시작했어요.")).toBeTruthy();

  // Someone else finished it; the screen is shown again and offers the thanks.
  current = { ...current, status: 'DONE', version: 3, completed_at: '2026-12-11T01:00:00Z', completed_by: doer };
  await view.rerender(detail(1));
  const thank = () => screen.getByRole('button', { name: '구성원 other-ac님에게 고마워요 보내기' });
  await waitFor(() => expect(thank()).toBeTruthy());
  expect(screen.getByText("'분리수거'을(를) 시작했어요.")).toBeTruthy();
  expect(listTaskThanks).toHaveBeenCalledTimes(1);

  // The doer has left the household: the task is as it was, so its thanks are read again along with it.
  jest.mocked(sendTaskThanks).mockRejectedValueOnce({ code: 'PT409', message: 'DOER_GONE' });
  await fireEvent.press(thank());
  const gone = '이 일을 끝낸 가족이 지금 가족 공간에 없어서 고마워요를 보낼 수 없어요.';
  expect(await screen.findByText(gone)).toBeTruthy();
  expect(screen.queryByText("'분리수거'을(를) 시작했어요.")).toBeNull();
  await waitFor(() => expect(listTaskThanks).toHaveBeenCalledTimes(2));
  expect(screen.getByText('상태: 완료')).toBeTruthy();

  // The completion was taken back before the next thanks arrived: the detail shows the task as it is now.
  jest.mocked(sendTaskThanks).mockImplementationOnce(async () => {
    current = { ...current, status: 'IN_PROGRESS', version: 4, completed_at: null, completed_by: null };
    throw { code: 'PT409', message: 'NOT_DONE' };
  });
  await fireEvent.press(thank());
  expect(await screen.findByText('완료가 취소된 집안일이에요. 다시 끝나면 고마워요를 보낼 수 있어요.')).toBeTruthy();
  expect(await screen.findByText('상태: 진행 중')).toBeTruthy();
  expect(screen.queryByText(gone)).toBeNull();
  expect(screen.queryByRole('header', { name: '고마워요' })).toBeNull();
});

test('TSK003_BTN_Assignee changes only the assignees with the stored version; delete asks first', async () => {
  let current = task({ version: 4, due_time: '09:30:00', item_id: 'purifier', item_name: '공기청정기' });
  jest.mocked(getTask).mockImplementation(async () => current);
  jest.mocked(updateTask).mockImplementation(async (input) => {
    current = { ...current, assignees: input.assignees, version: 5 };
    return { household_id: 'home', task_id: 'task-occ', occurrence_id: 'occ', version: 5 };
  });
  jest.mocked(deleteTask).mockResolvedValue({ household_id: 'home', occurrence_id: 'occ', deleted: true });
  const onClose = jest.fn();
  await show(<TaskDetail householdId="home" occurrenceId="occ" onEdit={jest.fn()} onSteps={jest.fn()} onOpenItem={jest.fn()} onRepeat={jest.fn()} onClose={onClose} />);
  await fireEvent.press(await screen.findByRole('button', { name: '담당 변경' }));
  await fireEvent.press(await screen.findByRole('checkbox', { name: '구성원 other-ac' }));
  await fireEvent.press(screen.getByRole('button', { name: '담당자 저장' }));
  expect(await screen.findByText('담당자를 바꿨어요.')).toBeTruthy();
  expect(updateTask).toHaveBeenCalledWith({
    householdId: 'home', occurrenceId: 'occ', expectedVersion: 4, title: '분리수거', description: '', priority: 'NORMAL', dueDate: '2026-12-11',
    dueTime: '09:30', assignees: ['me-account', 'other-account-id'], item: { id: 'purifier', name: '공기청정기' }, notify: true,
  }, 'request-1');
  expect(await screen.findByText('담당: 나, 구성원 other-ac')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '담당 변경' }));
  await fireEvent.press(await screen.findByRole('checkbox', { name: '나' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '구성원 other-ac' }));
  await fireEvent.press(screen.getByRole('button', { name: '담당자 저장' }));
  expect(screen.getByText('담당자를 1명 이상 선택해 주세요.')).toBeTruthy();
  expect(updateTask).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: '담당 변경 취소' }));

  await fireEvent.press(screen.getByRole('button', { name: '집안일 삭제' }));
  expect(screen.getByText("'분리수거'을(를) 삭제할까요? 삭제하면 집안일 목록에서 사라져요.")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(deleteTask).toHaveBeenCalledWith({ householdId: 'home', occurrenceId: 'occ', expectedVersion: 5 }, 'request-2');
});

test('S18 TSK-003 names members by their nickname, keeping 나 for me', async () => {
  jest.mocked(useMemberNames).mockReturnValue(new Map([['other-account-id', '엄마'], ['me-account', '아빠']]));
  jest.mocked(getTask).mockResolvedValue(task({ assignees: ['other-account-id', 'me-account'] }));
  jest.mocked(listTaskEvents).mockResolvedValue([
    { id: 1, actor_id: 'other-account-id', kind: 'CREATED', detail: {}, created_at: '2026-12-11T00:00:00Z' },
  ]);
  await show(<TaskDetail householdId="home" occurrenceId="occ" onEdit={jest.fn()} onSteps={jest.fn()} onOpenItem={jest.fn()} onRepeat={jest.fn()} onClose={jest.fn()} />);
  expect(await screen.findByText('담당: 나, 엄마')).toBeTruthy();
  expect(await screen.findByText('등록 · 엄마 · 12월 11일 09:00')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '담당 변경' }));
  expect(await screen.findByRole('checkbox', { name: '엄마' })).toBeTruthy();
  expect(screen.queryByText(/구성원 other-ac/)).toBeNull();
});

test('TC-012 the list shows step progress and leaves a task with steps to its detail instead of completing it', async () => {
  jest.mocked(listTasks).mockResolvedValue({ rows: [
    summary('a', '대청소', { status: 'IN_PROGRESS', step_count: 3, done_step_count: 1 }),
    summary('b', '분리수거'),
  ], next: null });
  await show(<TaskList householdId="home" onOpen={jest.fn()} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  expect(await screen.findByRole('button', { name: '대청소, 오늘 · 진행 중 · 단계 1/3 · 담당 나' })).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: /^대청소/ })).toBeNull();
  expect(screen.getByRole('checkbox', { name: '분리수거 했어요' })).toBeTruthy();
});

test('TC-012 the detail shows step progress, keeps completion closed while steps remain, and opens the steps', async () => {
  jest.mocked(getTask).mockResolvedValue(task({ status: 'IN_PROGRESS', step_count: 3, done_step_count: 1 }));
  const onSteps = jest.fn();
  await show(<TaskDetail householdId="home" occurrenceId="occ" onEdit={jest.fn()} onSteps={onSteps} onOpenItem={jest.fn()} onRepeat={jest.fn()} onClose={jest.fn()} />);
  expect(await screen.findByText('진행률: 1/3 단계 완료')).toBeTruthy();
  expect(screen.getByText('남은 단계 2개를 모두 끝내야 집안일을 완료할 수 있어요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '완료' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: '세부 단계' }));
  expect(onSteps).toHaveBeenCalledWith(expect.objectContaining({ occurrence_id: 'occ', step_count: 3 }));
  expect(changeTaskStatus).not.toHaveBeenCalled();
});

test('D-06 the list fills due repeat occurrences before its first page only, and still lists when the fill fails', async () => {
  jest.mocked(fillTaskOccurrences).mockRejectedValueOnce(new Error('Network request failed'));
  jest.mocked(listTasks).mockImplementation(async ({ filters, after }) => (filters.status === 'IN_PROGRESS' ? { rows: [], next: null } : after
    ? { rows: [summary('b', '다음 장', { total_count: 51 })], next: null }
    : { rows: [summary('a', '분리수거', { repeating: true, total_count: 51 })], next: { dueDate: today, dueTime: '24:00', id: 'a' } }));
  await show(<TaskList householdId="home" onOpen={jest.fn()} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  expect(await screen.findByRole('button', { name: '분리수거, 오늘 · 반복 · 담당 나' })).toBeTruthy();
  expect(fillTaskOccurrences).toHaveBeenCalledWith('home');
  expect(jest.mocked(fillTaskOccurrences).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(listTasks).mock.invocationCallOrder[0]);
  await fireEvent.press(screen.getByRole('button', { name: '더 보기' }));
  expect(await screen.findByRole('button', { name: /^다음 장, / })).toBeTruthy();
  expect(fillTaskOccurrences).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('radio', { name: '내 집안일' }));
  await waitFor(() => expect(fillTaskOccurrences).toHaveBeenCalledTimes(2));
});

const weekly: TaskRepeat = {
  rule_id: 'rule-1', frequency: 'WEEKLY', interval: 2, weekdays: [1, 4], day_of_month: null, starts_on: '2026-12-07', end_date: null,
  notify_before: 0, active: true, scheduled_date: '2026-12-11',
};

test('TSK-003 shows the repeat rule, opens TSK-005, and deletes only this occurrence of a repeating task', async () => {
  jest.mocked(getTask).mockResolvedValue(task({ repeating: true, repeat: weekly }));
  jest.mocked(deleteTask).mockResolvedValue({ household_id: 'home', occurrence_id: 'occ', deleted: true });
  const onRepeat = jest.fn();
  const onClose = jest.fn();
  await show(<TaskDetail householdId="home" occurrenceId="occ" onEdit={jest.fn()} onSteps={jest.fn()} onOpenItem={jest.fn()} onRepeat={onRepeat} onClose={onClose} />);
  expect(await screen.findByText('반복: 2주마다 월·목')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '반복 설정' }));
  expect(onRepeat).toHaveBeenCalledWith(expect.objectContaining({ occurrence_id: 'occ' }));
  await fireEvent.press(screen.getByRole('button', { name: '집안일 삭제' }));
  expect(screen.getByText("'분리수거'의 이 회차만 삭제할까요? 다른 회차와 완료 기록은 그대로 남아요. 반복은 계속돼요. 반복을 멈추려면 반복 설정에서 꺼 주세요.")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

test('S23-H TSK-003 says whose turns a repeating task goes round, in their order', async () => {
  jest.mocked(useMemberNames).mockReturnValue(new Map([['other-account-id', '아빠']]));
  jest.mocked(getTask)
    .mockResolvedValueOnce(task({ repeating: true, repeat: { ...weekly, rotation: ['other-account-id', 'me-account', 'kid-account-id'] } }))
    // Everyone of the order has left; a rule for the same people; a stopped rule that took turns.
    .mockResolvedValueOnce(task({ repeating: true, repeat: { ...weekly, rotation: [] } }))
    .mockResolvedValueOnce(task({ repeating: true, repeat: { ...weekly, rotation: null } }))
    .mockResolvedValueOnce(task({ repeat: { ...weekly, active: false, rotation: ['other-account-id', 'me-account'] } }));
  const open = () => show(<TaskDetail householdId="home" occurrenceId="occ" onEdit={jest.fn()} onSteps={jest.fn()} onOpenItem={jest.fn()} onRepeat={jest.fn()} onClose={jest.fn()} />);
  for (const line of ['반복: 2주마다 월·목 · 돌아가며 아빠 → 나 → 구성원 kid-acco', '반복: 2주마다 월·목 · 돌아가며 맡을 가족 없음', '반복: 2주마다 월·목', '반복: 중지됨']) {
    const shown = await open();
    expect(await screen.findByText(line)).toBeTruthy();
    expect(screen.getAllByText(/^반복: /)).toHaveLength(1);
    await shown.unmount();
  }
});

test('TSK-003 marks a stopped repeat and a single task', async () => {
  jest.mocked(getTask).mockResolvedValueOnce(task({ repeat: { ...weekly, active: false } })).mockResolvedValueOnce(task());
  const first = await show(<TaskDetail householdId="home" occurrenceId="occ" onEdit={jest.fn()} onSteps={jest.fn()} onOpenItem={jest.fn()} onRepeat={jest.fn()} onClose={jest.fn()} />);
  expect(await screen.findByText('반복: 중지됨')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '집안일 삭제' }));
  expect(screen.getByText("'분리수거'의 이 회차만 삭제할까요? 다른 회차와 완료 기록은 그대로 남아요.")).toBeTruthy();
  await first.unmount();
  await show(<TaskDetail householdId="home" occurrenceId="occ" onEdit={jest.fn()} onSteps={jest.fn()} onOpenItem={jest.fn()} onRepeat={jest.fn()} onClose={jest.fn()} />);
  expect(await screen.findByText('반복: 안 함')).toBeTruthy();
});

const newReceipt = { household_id: 'home', task_id: 'task-new', occurrence_id: 'occ-new', version: 4 };
const repeatSaved = { household_id: 'home', occurrence_id: 'occ-new', task_id: 'task-new', rule_id: 'rule', version: 5, generated: 13, removed: 0 };
const repeatOf = (extra: Partial<RepeatDraft>): RepeatDraft => ({
  enabled: true, frequency: 'WEEKLY', interval: '1', weekdays: [isoWeekday(today)], dayOfMonth: String(Number(today.slice(8, 10))), endType: 'NEVER',
  endDate: '', notifyBefore: '0', assign: 'FIXED', rotation: [], ...extra,
});
const every = (name: string) => within(screen.getByLabelText('반복')).getByRole('radio', { name });

test('S24-C a new task is once unless a repeat is chosen in the same form, and once sends no repeat', async () => {
  const onSaved = jest.fn();
  jest.mocked(createTask).mockResolvedValue(newReceipt);
  await show(<TaskForm householdId="home" onSaved={onSaved} onCancel={jest.fn()} />);
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '분리수거');
  expect(within(screen.getByLabelText('반복')).getAllByRole('radio').map((radio) => radio.props.accessibilityLabel)).toEqual(['한 번만', '매일', '매주', '매월']);
  expect(every('한 번만').props.accessibilityState).toMatchObject({ checked: true });
  expect(screen.queryByLabelText('요일 (1개 이상)')).toBeNull();
  expect(screen.queryByText(/돌아가며 맡기/)).toBeNull();
  // S22-G: the hints say what the labels do not, in one line each.
  expect(screen.getByText('기한 시각(없으면 오전 9시)에 담당자(없으면 등록한 사람)에게 알려요. 기한이 없으면 보내지 않아요.')).toBeTruthy();
  // Once, no day is needed.
  await fireEvent.changeText(screen.getByLabelText('기한 (선택, 예: 2026-03-01)'), '');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('occ-new'));
  expect(jest.mocked(createTask).mock.calls[0][0]).toMatchObject({ title: '분리수거', dueDate: '' });
  expect(setTaskRepeat).not.toHaveBeenCalled();
});

test('S24-C a weekly repeat follows the day it starts on until days are chosen; the task is made for the first of them, then the repeat', async () => {
  const onSaved = jest.fn();
  jest.mocked(createTask).mockResolvedValue(newReceipt);
  jest.mocked(setTaskRepeat).mockResolvedValue(repeatSaved);
  await show(<TaskForm householdId="home" onSaved={onSaved} onCancel={jest.fn()} />);
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '분리수거');
  await fireEvent.press(every('매주'));
  const day = (date: string) => within(screen.getByLabelText('요일 (1개 이상)')).getByRole('checkbox', { name: isoWeekdayLabels[isoWeekday(date)] });
  expect(day(today).props.accessibilityState).toMatchObject({ checked: true });
  expect(screen.getByText(`매주 ${isoWeekdayLabels[isoWeekday(today)]} · 처음은 오늘`)).toBeTruthy();
  expect(screen.getByText("끝나는 날과 돌아가며 맡기는 저장한 뒤 '반복 설정'에서 정해요.")).toBeTruthy();

  // A repeat needs a day to start on, and the day field says so.
  await fireEvent.changeText(screen.getByLabelText('시작일 (예: 2026-03-01)'), '');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(screen.getByText('반복을 시작할 날짜를 정해 주세요.')).toBeTruthy();
  expect(createTask).not.toHaveBeenCalled();
  const tomorrow = addDays(today, 1);
  await fireEvent.changeText(screen.getByLabelText('시작일 (예: 2026-03-01)'), tomorrow);
  expect(day(tomorrow).props.accessibilityState).toMatchObject({ checked: true });
  expect(day(today).props.accessibilityState).toMatchObject({ checked: false });

  // Another day of the week: the first task moves to it, so none is made on a day that was not chosen.
  const third = addDays(today, 3);
  await fireEvent.press(day(tomorrow));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(screen.getByText('매주 반복은 요일을 1개 이상 골라 주세요.')).toBeTruthy();
  expect(createTask).not.toHaveBeenCalled();
  await fireEvent.press(day(third));
  expect(screen.queryByText('매주 반복은 요일을 1개 이상 골라 주세요.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('occ-new'));
  expect(jest.mocked(createTask).mock.calls).toEqual([[expect.objectContaining({ title: '분리수거', dueDate: third }), 'request-1']]);
  expect(jest.mocked(setTaskRepeat).mock.calls).toEqual([[{
    householdId: 'home', occurrenceId: 'occ-new', expectedVersion: 4,
    draft: repeatOf({ weekdays: [isoWeekday(third)], dayOfMonth: String(Number(tomorrow.slice(8, 10))) }),
  }, 'request-2']]);
});

test('S24-C every other day and monthly are chosen in the same form; an interval out of range or no day of the month sends nothing', async () => {
  const onSaved = jest.fn();
  jest.mocked(createTask).mockResolvedValue(newReceipt);
  jest.mocked(setTaskRepeat).mockResolvedValue(repeatSaved);
  await show(<TaskForm householdId="home" initialDueDate="2027-01-10" onSaved={onSaved} onCancel={jest.fn()} />);
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '관리비 내기');
  await fireEvent.press(every('매일'));
  await fireEvent.changeText(screen.getByLabelText('며칠마다 (1이면 매일)'), '0');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(screen.getByText('반복 간격은 1~365 사이의 숫자로 입력해 주세요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('며칠마다 (1이면 매일)'), '2');
  expect(screen.getByText(/^2일마다 · 처음은 /)).toBeTruthy();

  await fireEvent.press(every('매월'));
  expect(screen.getByLabelText('몇 달마다 (1이면 매월)').props.value).toBe('1');
  expect(screen.getByLabelText('반복할 날짜 (1~31일)').props.value).toBe('10');
  await fireEvent.changeText(screen.getByLabelText('반복할 날짜 (1~31일)'), '');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(screen.getByText('반복할 날짜는 1~31일 사이로 입력해 주세요.')).toBeTruthy();
  expect(createTask).not.toHaveBeenCalled();
  // The 5th has passed on the 10th, so it starts next month.
  await fireEvent.changeText(screen.getByLabelText('반복할 날짜 (1~31일)'), '5');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('occ-new'));
  expect(jest.mocked(createTask).mock.calls[0][0]).toMatchObject({ dueDate: '2027-02-05' });
  expect(jest.mocked(setTaskRepeat).mock.calls[0][0].draft).toMatchObject({ enabled: true, frequency: 'MONTHLY', interval: '1', dayOfMonth: '5' });
});

test('S24-C when only the repeat fails the task is not made again: the repeat alone is sent again, or left out', async () => {
  const onSaved = jest.fn();
  jest.mocked(createTask).mockResolvedValue(newReceipt);
  jest.mocked(setTaskRepeat).mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValue(repeatSaved);
  const first = await show(<TaskForm householdId="home" onSaved={onSaved} onCancel={jest.fn()} />);
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '분리수거');
  await fireEvent.press(every('매일'));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByRole('header', { name: '반복은 아직 저장하지 못했어요' })).toBeTruthy();
  expect(screen.getByText("'분리수거'은(는) 한 번 하는 집안일로 등록됐어요. 반복만 다시 저장하면 돼요.")).toBeTruthy();
  expect(screen.getByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  // The form is gone, so the task cannot be sent a second time.
  expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
  expect(onSaved).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '반복 다시 저장' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('occ-new'));
  expect(createTask).toHaveBeenCalledTimes(1);
  // The same request, so a repeat the server did save is not saved twice.
  const [sent, again] = jest.mocked(setTaskRepeat).mock.calls;
  expect(again).toEqual(sent);
  await first.unmount();

  onSaved.mockClear();
  jest.mocked(setTaskRepeat).mockRejectedValue(new Error('Network request failed'));
  await show(<TaskForm householdId="home" onSaved={onSaved} onCancel={jest.fn()} />);
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '분리수거');
  await fireEvent.press(every('매일'));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await fireEvent.press(await screen.findByRole('button', { name: '반복 없이 두기' }));
  expect(onSaved).toHaveBeenCalledWith('occ-new');
});

test('S24-C the tasks tab has one way to add, beside the starter kit, and leaving with a repeat chosen asks first', async () => {
  const onAdd = jest.fn();
  const onOpenStarter = jest.fn();
  const onCancel = jest.fn();
  jest.mocked(listTasks).mockResolvedValue({ rows: [], next: null });
  const list = await show(<TaskList householdId="home" onOpen={jest.fn()} onAdd={onAdd} onOpenStarter={onOpenStarter} />);
  await fireEvent.press(await screen.findByRole('button', { name: '집안일 추가' }));
  expect(onAdd).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: /반복/ })).toBeNull();
  // S23-C: the starter kit is one press from the list.
  await fireEvent.press(screen.getByRole('button', { name: '생활 묶음: 자주 하는 일 고르기' }));
  expect(onOpenStarter).toHaveBeenCalledTimes(1);
  await list.unmount();
  await show(<TaskForm householdId="home" onSaved={jest.fn()} onCancel={onCancel} />);
  await fireEvent.press(within(await screen.findByLabelText('반복')).getByRole('radio', { name: '매일' }));
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(screen.getByText('작성 중인 내용을 버릴까요?')).toBeTruthy();
  expect(onCancel).not.toHaveBeenCalled();
});

test('S24-C a deadline\'s prep task has no repeat to choose: it cannot repeat, and its day is a due date', async () => {
  await show(<TaskForm householdId="home" deadline={{ id: 'passport', title: '여권', allowedAssignees: ['me-account'] }} onSaved={jest.fn()} onCancel={jest.fn()} />);
  expect(await screen.findByLabelText('집안일 이름')).toBeTruthy();
  expect(screen.queryByLabelText('반복')).toBeNull();
  expect(screen.getByLabelText('기한 (선택, 예: 2026-03-01)')).toBeTruthy();
});

test('TSK-002 edit of a repeating occurrence explains what changes for this occurrence only', async () => {
  await show(<TaskForm householdId="home" task={task({ repeating: true, repeat: weekly })} onSaved={jest.fn()} onCancel={jest.fn()} />);
  expect(await screen.findByText(/^반복 집안일의 한 회차예요\. 기한·시간·담당은 이 회차만, 나머지는 반복 전체가 바뀌어요/)).toBeTruthy();
  expect(screen.queryByLabelText('반복')).toBeNull();
});

// S23-K: a picture on a task (TSK002_Picture).
const hidden = { includeHiddenElements: true };
const pictureWords = [
  '없음', '청소', '닦기', '화장실', '설거지', '요리', '빨래', '옷', '이불', '쓰레기', '분리수거', '화분', '반려동물', '장보기', '돈', '씻기',
  '양치', '약', '공부', '책', '장난감', '신발', '운동', '차', '고치기', '기타',
];
const pictureNotReady = "그림은 서버를 업데이트한 뒤에 붙일 수 있어요. 그림을 '없음'으로 두고 저장해 주세요.";

test('S23-K TSK-002 a picture is chosen after the name from tiles read as radios, none first, and saved with the task', async () => {
  const onSaved = jest.fn();
  let finish: (receipt: { household_id: string; task_id: string; occurrence_id: string; version: number }) => void = () => undefined;
  jest.mocked(createTask).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await show(<TaskForm householdId="home" onSaved={onSaved} onCancel={jest.fn()} />);
  // Folded to the choice until asked for; the group is named for the web's screen readers (a native one reads each tile).
  expect(await screen.findByText('그림 (선택)')).toBeTruthy();
  expect(screen.queryByRole('radio', { name: '설거지' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '그림 고르기' }));
  const group = screen.getByLabelText('그림 (선택)');
  expect(group.props.role).toBe('radiogroup');
  expect(within(group).getAllByRole('radio').map((tile) => tile.props.accessibilityLabel)).toEqual(pictureWords);
  expect(within(group).getByRole('radio', { name: '없음', checked: true })).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('집안일 이름'), '설거지');
  await fireEvent.press(within(group).getByRole('radio', { name: '빨래' }));
  await fireEvent.press(within(group).getByRole('radio', { name: '설거지' }));
  expect(within(group).getAllByRole('radio', { checked: true }).map((tile) => tile.props.accessibilityLabel)).toEqual(['설거지']);
  await fireEvent.press(screen.getByRole('button', { name: '그림 닫기' }));
  expect(screen.getByText('🍽️', hidden)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '그림 고르기' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  // While it is saved the picture cannot be changed.
  expect(within(screen.getByLabelText('그림 (선택)')).getAllByRole('radio').every((tile) => tile.props.accessibilityState.disabled)).toBe(true);
  await fireEvent.press(screen.getByRole('radio', { name: '빨래' }));
  expect(screen.getByRole('radio', { name: '설거지', checked: true })).toBeTruthy();
  await act(async () => finish({ household_id: 'home', task_id: 'task-new', occurrence_id: 'occ-new', version: 1 }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('occ-new'));
  expect(jest.mocked(createTask).mock.calls).toEqual([[expect.objectContaining({ title: '설거지', picture: 'DISHES' }), 'request-1']]);
});

test('S23-K TSK-002 edit starts from the task\'s picture and can take it away; with a server that keeps none there is nothing to choose and the picture is left alone', async () => {
  jest.mocked(updateTask).mockResolvedValue({ household_id: 'home', task_id: 'task-occ', occurrence_id: 'occ', version: 2 });
  const onSaved = jest.fn();
  const view = await show(<TaskForm householdId="home" task={task({ picture: 'BROOM' })} onSaved={onSaved} onCancel={jest.fn()} />);
  expect(await screen.findByText('청소')).toBeTruthy();
  expect(screen.getByText('🧹', hidden)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '그림 고르기' }));
  expect(screen.getByRole('radio', { name: '청소', checked: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '없음' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(updateTask).toHaveBeenLastCalledWith(expect.objectContaining({ occurrenceId: 'occ', picture: null }), 'request-1');
  await view.unmount();

  // A server before migration 42 gives no picture with the task: the edit is sent as before, which leaves it alone.
  await show(<TaskForm householdId="home" task={task()} onSaved={onSaved} onCancel={jest.fn()} />);
  expect((await screen.findByLabelText('집안일 이름')).props.value).toBe('분리수거');
  expect(screen.queryByText('그림 (선택)')).toBeNull();
  expect(screen.queryByRole('button', { name: '그림 고르기' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
  expect(jest.mocked(updateTask).mock.calls[1][0].picture).toBeUndefined();
});

test('S23-K TSK-002 a server that keeps no pictures yet is explained, and the task saves once the picture is none', async () => {
  const onSaved = jest.fn();
  const unknown = { code: 'PGRST202', message: 'Could not find the function public.create_task' };
  jest.mocked(createTask).mockRejectedValueOnce(unknown).mockResolvedValueOnce({ household_id: 'home', task_id: 'task-new', occurrence_id: 'occ-new', version: 1 });
  await show(<TaskForm householdId="home" onSaved={onSaved} onCancel={jest.fn()} />);
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '약 먹기');
  await fireEvent.press(screen.getByRole('button', { name: '그림 고르기' }));
  await fireEvent.press(screen.getByRole('radio', { name: '약' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText(pictureNotReady)).toBeTruthy();
  expect(onSaved).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('radio', { name: '없음' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('occ-new'));
  // A changed form is a new request (TSK-002).
  expect(jest.mocked(createTask).mock.calls.map(([values, id]) => [values.picture, id])).toEqual([['MEDICINE', 'request-1'], [null, 'request-2']]);
});

test('S23-K TSK-002 without a picture the server\'s missing command reads as any other, and a deadline\'s task has no picture to choose', async () => {
  jest.mocked(createTask).mockRejectedValueOnce({ code: 'PGRST202', message: 'Could not find the function public.create_task' });
  const view = await show(<TaskForm householdId="home" onSaved={jest.fn()} onCancel={jest.fn()} />);
  await fireEvent.changeText(await screen.findByLabelText('집안일 이름'), '분리수거');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByText('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.queryByText(pictureNotReady)).toBeNull();
  await view.unmount();

  await show(<TaskForm householdId="home" deadline={{ id: 'passport', title: '여권', allowedAssignees: ['me-account'] }} onSaved={jest.fn()} onCancel={jest.fn()} />);
  expect(await screen.findByLabelText('집안일 이름')).toBeTruthy();
  expect(screen.queryByText('그림 (선택)')).toBeNull();
  expect(screen.queryByRole('button', { name: '그림 고르기' })).toBeNull();
});

test('S23-K TSK003_BTN_Assignee sends the picture the task has, so changing who does it keeps it', async () => {
  jest.mocked(getTask).mockResolvedValue(task({ version: 4, picture: 'BROOM' }));
  jest.mocked(updateTask).mockResolvedValue({ household_id: 'home', task_id: 'task-occ', occurrence_id: 'occ', version: 5 });
  await render(detail(0));
  await fireEvent.press(await screen.findByRole('button', { name: '담당 변경' }));
  await fireEvent.press(await screen.findByRole('checkbox', { name: '구성원 other-ac' }));
  await fireEvent.press(screen.getByRole('button', { name: '담당자 저장' }));
  expect(await screen.findByText('담당자를 바꿨어요.')).toBeTruthy();
  expect(updateTask).toHaveBeenCalledWith(expect.objectContaining({ expectedVersion: 4, assignees: ['me-account', 'other-account-id'], picture: 'BROOM' }), 'request-1');
});

test('S23-K TSK-001 shows a known picture before the faces of a row, which reads as before; TSK-003 shows it beside the name and reads its word', async () => {
  jest.mocked(listTasks).mockResolvedValue({ rows: [
    summary('a', '설거지', { picture: 'DISHES' }), summary('b', '분리수거', { picture: null }), summary('c', '새 그림', { picture: 'UNICORN' }), summary('d', '예전 서버'),
  ], next: null });
  const view = await show(<TaskList householdId="home" onOpen={jest.fn()} onAdd={jest.fn()} onOpenStarter={jest.fn()} />);
  const dishes = await screen.findByRole('button', { name: '설거지, 오늘 · 담당 나' });
  const picture = within(dishes).getByTestId('task-picture', hidden);
  expect(within(picture).getByText('🍽️', hidden).props).toMatchObject({ 'aria-hidden': true });
  // First, then the faces.
  expect(picture.parent?.children[0]).toBe(picture);
  expect(within(picture.parent!).getByTestId('assignee-faces', hidden)).toBeTruthy();
  expect(screen.getAllByTestId('task-picture', hidden)).toHaveLength(1);
  expect(within(dishes).getByTestId('assignee-faces', hidden)).toBeTruthy();
  expect(screen.getAllByTestId('assignee-faces', hidden)).toHaveLength(4);
  await view.unmount();

  jest.mocked(getTask).mockResolvedValue(task({ title: '설거지', picture: 'DISHES' }));
  const shown = await render(detail(0));
  expect(await screen.findByRole('header', { name: '설거지' })).toBeTruthy();
  expect(screen.getByRole('img', { name: '그림: 설거지' })).toBeTruthy();
  await shown.unmount();
  for (const picture of [null, 'UNICORN', undefined]) {
    jest.mocked(getTask).mockResolvedValue(task({ title: '설거지', picture }));
    const again = await render(detail(0));
    expect(await screen.findByRole('header', { name: '설거지' })).toBeTruthy();
    expect(screen.queryByTestId('task-picture', hidden)).toBeNull();
    await again.unmount();
  }
});
