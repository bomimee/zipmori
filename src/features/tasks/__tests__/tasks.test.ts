import { supabase } from '@/lib/supabase';
import { householdMoment, householdToday } from '@/shared/dates';
import {
  addTaskStep, assigneeSummary, changeTaskStatus, changeTaskStep, deleteTaskStep, describeTaskEvent, listTaskSteps, moveStep, progressText,
  reorderTaskSteps, repeatRowDetail, stepsRemaining, taskRowDetail, updateTaskStep, validateStepDraft, createDeadlineTask, createTask, defaultTaskFilters, deleteTask, draftOfTask, formatDue, getTask, isStaleTaskError, listTaskEvents,
  groupOpenTasks, groupTaskHistory, listTaskHistory, listTasks, newTaskDraft, statusText, taskActionErrorMessage, taskErrorMessage, taskHistoryDetail,
  taskHistoryErrorMessage, updateTask, validateTaskDraft, type Task, type TaskHistoryRow, type TaskSummary,
} from '../tasks';

jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));

const rpc = () => jest.mocked(supabase!.rpc);
const summary = (id: string, extra: Partial<TaskSummary> = {}): TaskSummary => ({
  occurrence_id: id, task_id: `task-${id}`, title: id, priority: 'NORMAL', due_date: '2026-12-11', due_time: null, status: 'READY',
  overdue: false, assignees: ['me'], item_id: null, version: 1, updated_at: '2026-12-11T00:00:00Z', total_count: 60, step_count: 0, done_step_count: 0, repeating: false, ...extra,
});
const task = (extra: Partial<Task> = {}): Task => {
  const { total_count: _ignored, ...base } = summary('occ');
  return {
    ...base, title: '분리수거', description: null, notify: true, item_name: null, started_at: null, started_by: null,
    completed_at: null, completed_by: null, created_by: 'me', created_at: '2026-12-11T00:00:00Z', repeat: null, ...extra,
  };
};

beforeEach(() => rpc().mockReset());

test('the household day is Asia/Seoul: it turns at 15:00 UTC', () => {
  expect(householdToday(new Date('2026-12-10T14:59:59Z'))).toBe('2026-12-10');
  expect(householdToday(new Date('2026-12-10T15:00:00Z'))).toBe('2026-12-11');
});

test('TSK-002: a title and one assignee are required; due date defaults to today, time needs a date', () => {
  const draft = newTaskDraft('2026-12-11', 'me');
  expect(draft).toEqual({ title: '', description: '', priority: 'NORMAL', dueDate: '2026-12-11', dueTime: '', assignees: ['me'], item: null, notify: true, picture: null });
  expect(validateTaskDraft(draft)).toEqual({ title: '집안일 이름은 1~100자로 입력해 주세요.' });
  expect(validateTaskDraft({ ...draft, title: '📌'.repeat(100), dueTime: '23:59' })).toEqual({});
  expect(validateTaskDraft({ ...draft, title: '📌'.repeat(101), description: '가'.repeat(1001), dueDate: '2026-02-30', dueTime: '24:00', assignees: [] })).toEqual({
    title: '집안일 이름은 1~100자로 입력해 주세요.', description: '설명은 1000자 이하로 입력해 주세요.',
    dueDate: '기한은 2026-03-01처럼 실제 날짜로 입력해 주세요.', dueTime: '시간은 09:30처럼 00:00~23:59로 입력해 주세요.',
    assignees: '담당자를 1명 이상 선택해 주세요.',
  });
  expect(validateTaskDraft({ ...draft, title: '집안일', dueDate: '', dueTime: '09:00' })).toEqual({ dueTime: '시간을 정하려면 기한 날짜도 입력해 주세요.' });
  expect(validateTaskDraft({ ...draft, title: '집안일', dueDate: '' })).toEqual({});
  expect(validateTaskDraft({ ...draft, title: '집안일', assignees: Array.from({ length: 21 }, (_, i) => `m${i}`) }))
    .toEqual({ assignees: '담당자는 20명까지 선택할 수 있어요.' });
  expect(newTaskDraft('2026-12-11', null).assignees).toEqual([]);
  expect(draftOfTask(task({ due_time: '09:30:00', description: '화요일', item_id: 'item', item_name: '공기청정기', assignees: ['a', 'b'] }))).toEqual({
    title: '분리수거', description: '화요일', priority: 'NORMAL', dueDate: '2026-12-11', dueTime: '09:30', assignees: ['a', 'b'],
    item: { id: 'item', name: '공기청정기' }, notify: true,
  });
  // S23-K: the task's picture, none, or not known (a server before migration 42), which an edit then leaves alone.
  expect([draftOfTask(task({ picture: 'BED' })).picture, draftOfTask(task({ picture: null })).picture, draftOfTask(task()).picture]).toEqual(['BED', null, undefined]);
});

test('due dates read relative to today; OVERDUE is shown beside the status', () => {
  const today = '2026-12-11';
  expect(formatDue(null, null, today)).toBe('기한 없음');
  expect(formatDue('2026-12-11', '09:30:00', today)).toBe('오늘 09:30');
  expect(formatDue('2026-12-12', null, today)).toBe('내일');
  expect(formatDue('2026-12-10', null, today)).toBe('어제');
  expect(formatDue('2026-12-24', '18:00:00', today)).toBe('12월 24일 (목) 18:00');
  expect(formatDue('2027-01-01', null, today)).toBe('2027년 1월 1일 (금)');
  expect(statusText({ status: 'READY', overdue: true })).toBe('예정 · 기한 지남');
  expect(statusText({ status: 'DONE', overdue: false })).toBe('완료');
});

test('TSK-001 sends the filters and pages on due date, time and id with sentinels for missing values', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => summary(`o${i}`));
  rows[49] = summary('last', { due_date: null, due_time: null });
  rpc().mockResolvedValueOnce({ data: rows, error: null } as never);
  const filters = { ...defaultTaskFilters, view: 'MY' as const, period: 'TODAY' as const, status: 'OVERDUE' as const, assignee: 'a', query: ' 우유 ' };
  const page = await listTasks({ householdId: 'home', filters });
  expect(page.next).toEqual({ dueDate: 'infinity', dueTime: '24:00', id: 'last' });
  expect(rpc()).toHaveBeenCalledWith('list_tasks', {
    p_household_id: 'home', p_view: 'MY', p_period: 'TODAY', p_status: 'OVERDUE', p_assignee: 'a', p_query: '우유',
    p_after_due_date: null, p_after_due_time: null, p_after_id: null, p_limit: 50,
  });
  rpc().mockResolvedValueOnce({ data: [summary('x', { due_time: '09:00:00' })], error: null } as never);
  const more = await listTasks({ householdId: 'home', filters: defaultTaskFilters, after: page.next });
  expect(more.next).toBeNull();
  expect(rpc()).toHaveBeenLastCalledWith('list_tasks', expect.objectContaining({
    p_query: null, p_after_due_date: 'infinity', p_after_due_time: '24:00', p_after_id: 'last',
  }));
  rpc().mockResolvedValueOnce({ data: [], error: null } as never);
  await expect(getTask('home', 'gone')).rejects.toEqual({ code: 'PT404', message: 'NOT_FOUND' });
  rpc().mockResolvedValueOnce({ data: [{ id: 1, kind: 'CREATED' }], error: null } as never);
  await expect(listTaskEvents('home', 'occ')).resolves.toEqual([{ id: 1, kind: 'CREATED' }]);
  expect(rpc()).toHaveBeenLastCalledWith('list_task_events', { p_household_id: 'home', p_occurrence_id: 'occ', p_limit: 50 });
});

test('task commands send trimmed values, sorted assignees and the request id', async () => {
  const receipt = { household_id: 'home', task_id: 't', occurrence_id: 'o', version: 1 };
  rpc().mockResolvedValue({ data: receipt, error: null } as never);
  const draft = {
    title: ' 분리수거 ', description: '  ', priority: 'HIGH' as const, dueDate: '2026-12-11', dueTime: '', assignees: ['b', 'a'],
    item: { id: 'item', name: '봉투' }, notify: false,
  };
  await expect(createTask({ householdId: 'home', ...draft }, 'create-request')).resolves.toEqual(receipt);
  expect(rpc()).toHaveBeenLastCalledWith('create_task', {
    p_request_id: 'create-request', p_household_id: 'home', p_title: '분리수거', p_description: null, p_priority: 'HIGH',
    p_due_date: '2026-12-11', p_due_time: null, p_assignees: ['a', 'b'], p_item_id: 'item', p_notify: false,
  });
  expect(draft.assignees).toEqual(['b', 'a']);
  await updateTask({ householdId: 'home', occurrenceId: 'o', expectedVersion: 3, ...draft, dueTime: '07:30', item: null }, 'update-request');
  expect(rpc()).toHaveBeenLastCalledWith('update_task', expect.objectContaining({
    p_request_id: 'update-request', p_occurrence_id: 'o', p_expected_version: 3, p_due_time: '07:30', p_item_id: null,
  }));
  await changeTaskStatus({ householdId: 'home', occurrenceId: 'o', action: 'COMPLETE' }, 'status-request');
  expect(rpc()).toHaveBeenLastCalledWith('change_task_status', { p_request_id: 'status-request', p_household_id: 'home', p_occurrence_id: 'o', p_action: 'COMPLETE' });
  await deleteTask({ householdId: 'home', occurrenceId: 'o', expectedVersion: 4 }, 'delete-request');
  expect(rpc()).toHaveBeenLastCalledWith('delete_task', { p_request_id: 'delete-request', p_household_id: 'home', p_occurrence_id: 'o', p_expected_version: 4 });
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'ALREADY_DONE' } } as never);
  await expect(changeTaskStatus({ householdId: 'home', occurrenceId: 'o', action: 'COMPLETE' }, 'r')).rejects.toEqual({ code: 'PT409', message: 'ALREADY_DONE' });
});

test('S23-K a picture goes with the task only when it has one; an edit leaves it alone while the picture is not known', async () => {
  const receipt = { household_id: 'home', task_id: 't', occurrence_id: 'o', version: 2 };
  rpc().mockResolvedValue({ data: receipt, error: null } as never);
  const values = { householdId: 'home', ...newTaskDraft('2026-12-24', 'me'), title: '설거지' };
  const sent = {
    p_request_id: 'r', p_household_id: 'home', p_title: '설거지', p_description: null, p_priority: 'NORMAL', p_due_date: '2026-12-24', p_due_time: null,
    p_assignees: ['me'], p_item_id: null, p_notify: true,
  };
  // Without a picture: the command as it was called before, so a server before migration 42 makes the task too.
  await createTask(values, 'r');
  await createTask({ ...values, picture: undefined }, 'r');
  await expect(createTask({ ...values, picture: 'DISHES' }, 'r')).resolves.toEqual(receipt);
  expect(rpc().mock.calls).toEqual([['create_task', sent], ['create_task', sent], ['create_task', { ...sent, p_picture: 'DISHES' }]]);

  rpc().mockClear();
  const edit = { ...values, occurrenceId: 'o', expectedVersion: 1 };
  const edited = { ...sent, p_occurrence_id: 'o', p_expected_version: 1 };
  await updateTask({ ...edit, picture: 'DISHES' }, 'r');
  await updateTask({ ...edit, picture: null }, 'r');
  await updateTask({ ...edit, picture: undefined }, 'r');
  expect(rpc().mock.calls).toEqual([['update_task', { ...edited, p_picture: 'DISHES' }], ['update_task', { ...edited, p_picture: null }], ['update_task', edited]]);

  // A deadline's task is made by its own command, which keeps no picture.
  rpc().mockClear();
  await createDeadlineTask({ ...values, picture: 'DISHES', deadlineId: 'd' }, 'r');
  const { p_item_id: _noItem, ...deadlineFields } = sent;
  expect(rpc().mock.calls).toEqual([['create_deadline_task', { ...deadlineFields, p_deadline_id: 'd' }]]);
});

test('S23-K a server before migration 42 refuses a picture; a suggested one is left out on the same request, a chosen one is not', async () => {
  const receipt = { household_id: 'home', task_id: 't', occurrence_id: 'o', version: 1 };
  const unknown = { code: 'PGRST202', message: 'Could not find the function public.create_task(...) in the schema cache' };
  const values = { householdId: 'home', ...newTaskDraft('2026-12-24', 'me'), title: '화분 물주기', picture: 'PLANT' };
  const plain = {
    p_request_id: 'r', p_household_id: 'home', p_title: '화분 물주기', p_description: null, p_priority: 'NORMAL', p_due_date: '2026-12-24',
    p_due_time: null, p_assignees: ['me'], p_item_id: null, p_notify: true,
  };

  // Chosen in the form: the refusal is the form's to explain, and nothing is sent again.
  rpc().mockResolvedValueOnce({ data: null, error: unknown } as never);
  await expect(createTask(values, 'r')).rejects.toEqual(unknown);
  expect(rpc()).toHaveBeenCalledTimes(1);

  // Suggested by the starter kit: once more without the picture, with the same request.
  rpc().mockReset();
  rpc().mockResolvedValueOnce({ data: null, error: unknown } as never).mockResolvedValueOnce({ data: receipt, error: null } as never);
  await expect(createTask(values, 'r', { dropUnknownPicture: true })).resolves.toEqual(receipt);
  expect(rpc().mock.calls).toEqual([['create_task', { ...plain, p_picture: 'PLANT' }], ['create_task', plain]]);

  // Any other refusal stands, and so does one where no picture was sent.
  for (const [input, error] of [[values, { code: 'PT409', message: 'CONFLICT' }], [{ ...values, picture: null }, unknown]] as const) {
    rpc().mockReset();
    rpc().mockResolvedValueOnce({ data: null, error } as never);
    await expect(createTask(input, 'r', { dropUnknownPicture: true })).rejects.toEqual(error);
    expect(rpc()).toHaveBeenCalledTimes(1);
  }
  // The second try's own refusal is what is told.
  rpc().mockReset();
  rpc().mockResolvedValueOnce({ data: null, error: unknown } as never).mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'CONFLICT' } } as never);
  await expect(createTask(values, 'r', { dropUnknownPicture: true })).rejects.toEqual({ code: 'PT409', message: 'CONFLICT' });
});

test('task errors read as next steps; stale copies are told apart from a missing item', () => {
  expect(taskErrorMessage({ code: '22023', message: 'ASSIGNEE_REQUIRED' })).toBe('담당자를 1명 이상 선택해 주세요.');
  expect(taskErrorMessage({ code: '22023', message: 'ASSIGNEE_NOT_MEMBER' })).toBe('선택한 담당자 중 지금 가족 구성원이 아닌 사람이 있어요. 담당자를 다시 골라 주세요.');
  expect(taskErrorMessage({ code: 'PT404', message: 'ITEM_NOT_FOUND' })).toBe('연결한 물건이 삭제됐거나 접근할 수 없어요. 물건 연결을 해제하거나 다시 골라 주세요.');
  expect(taskErrorMessage({ code: 'PT409', message: 'ALREADY_DONE' })).toBe('이미 완료된 집안일이에요. 최신 상태를 확인해 주세요.');
  expect(taskErrorMessage({ code: 'PT409', message: 'TASK_CHANGED' })).toBe('다른 가족이 먼저 이 집안일을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.');
  expect(taskErrorMessage({ code: 'PT404', message: 'NOT_FOUND' })).toBe('집안일을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.');
  expect(taskErrorMessage({ code: 'PGRST202', message: 'x' })).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect([{ code: 'PT409', message: 'ALREADY_DONE' }, { code: 'PT404', message: 'NOT_FOUND' }, { code: 'PT404', message: 'ITEM_NOT_FOUND' },
    { code: '22023', message: 'ASSIGNEE_REQUIRED' }].map(isStaleTaskError)).toEqual([true, true, false, false]);
});

test('rows and history name me first and read in household time', () => {
  expect(householdMoment('2026-12-10T15:05:00Z')).toBe('12월 11일 00:05');
  expect(assigneeSummary(['b-account', 'me'], 'me')).toBe('나 외 1명');
  expect(assigneeSummary(['abcdefgh-1234'], 'me')).toBe('구성원 abcdefgh');
  expect(assigneeSummary([], 'me')).toBe('담당자 없음');
  expect(taskRowDetail(summary('o', { due_time: '09:30:00', overdue: true, assignees: ['b-account', 'me', 'c-account'], priority: 'HIGH' }), 'me', '2026-12-11'))
    .toBe('오늘 09:30 · 기한 지남 · 담당 나 외 2명 · 우선순위 높음');
  expect(taskRowDetail(summary('o', { assignees: [], due_date: null, status: 'IN_PROGRESS' }), 'me', '2026-12-11')).toBe('기한 없음 · 진행 중 · 담당자 없음');
  // S24-H: a row that was checked off stays on the list, so it says what became of it.
  expect((['READY', 'DONE', 'SKIPPED'] as const).map((status) => taskRowDetail(summary('o', { status }), 'me', '2026-12-11'))).toEqual(['오늘 · 담당 나', '오늘 · 완료 · 담당 나', '오늘 · 넘어감 · 담당 나']);
  const at = '2026-12-11T00:30:00Z';
  expect(describeTaskEvent({ id: 1, actor_id: 'me', kind: 'CREATED', detail: {}, created_at: at }, 'me')).toBe('등록 · 나 · 12월 11일 09:30');
  expect(describeTaskEvent({ id: 2, actor_id: 'abcdefgh-x', kind: 'UPDATED', detail: { fields: ['title', 'due', 'assignees'] }, created_at: at }, 'me'))
    .toBe('수정 (이름·기한·담당자) · 구성원 abcdefgh · 12월 11일 09:30');
  // S23-K: a new picture is one of the changes.
  expect(describeTaskEvent({ id: 9, actor_id: 'me', kind: 'UPDATED', detail: { fields: ['title', 'picture'] }, created_at: at }, 'me'))
    .toBe('수정 (이름·그림) · 나 · 12월 11일 09:30');
  expect(describeTaskEvent({ id: 3, actor_id: null, kind: 'UPDATED', detail: { fields: [] }, created_at: at }, 'me'))
    .toBe('수정 (바뀐 내용 없음) · 탈퇴한 구성원 · 12월 11일 09:30');
  expect(describeTaskEvent({ id: 4, actor_id: 'admin-123456', kind: 'UNASSIGNED', detail: { user_id: 'leaver-12345', reason: 'MEMBER_REMOVED' }, created_at: at }, 'me'))
    .toBe('구성원 leaver-1 담당 해제 (가족 공간에서 나감) · 구성원 admin-12 · 12월 11일 09:30');
  expect(describeTaskEvent({ id: 6, actor_id: 'owner-123456', kind: 'UNASSIGNED', detail: { user_id: 'reader-12345', reason: 'ACCESS_REVOKED' }, created_at: at }, 'me'))
    .toBe('구성원 reader-1 담당 해제 (만료일을 볼 수 있는 범위에서 빠짐) · 구성원 owner-12 · 12월 11일 09:30');
  // S18-D: the purge blanks a deleted account's id in history; the event stays and names it as withdrawn.
  expect(describeTaskEvent({ id: 7, actor_id: null, kind: 'UNASSIGNED', detail: { user_id: null, reason: 'MEMBER_REMOVED' }, created_at: at }, 'me'))
    .toBe('탈퇴한 구성원 담당 해제 (가족 공간에서 나감) · 탈퇴한 구성원 · 12월 11일 09:30');
  expect(describeTaskEvent({ id: 8, actor_id: 'me', kind: 'UNASSIGNED', detail: {}, created_at: at }, 'me')).toBe('담당 해제 · 나 · 12월 11일 09:30');
  expect(describeTaskEvent({ id: 5, actor_id: 'me', kind: 'REOPENED', detail: { from: 'DONE', to: 'READY' }, created_at: at }, 'me')).toBe('완료 취소 · 나 · 12월 11일 09:30');
  // S24-F: taken back from passed over is not a completion undone.
  expect(describeTaskEvent({ id: 10, actor_id: 'me', kind: 'SKIPPED', detail: { from: 'READY', to: 'SKIPPED' }, created_at: at }, 'me')).toBe('이번엔 넘어가기 · 나 · 12월 11일 09:30');
  expect(describeTaskEvent({ id: 11, actor_id: 'me', kind: 'REOPENED', detail: { from: 'SKIPPED', to: 'READY' }, created_at: at }, 'me')).toBe('다시 할 것으로 · 나 · 12월 11일 09:30');
});

test('S24-F what is to do is grouped by its day in the list\'s order, each chore once in its latest copy', () => {
  const rows = [
    summary('b', { due_date: '2026-12-11', due_time: '09:00:00' }), summary('a', { due_date: '2026-12-11' }), summary('c', { due_date: null }),
    summary('d', { due_date: '2026-12-10' }), summary('e', { due_date: '2026-12-12', due_time: '08:00:00' }), summary('g', { due_date: '2026-12-09' }),
    summary('f', { due_date: '2026-12-11', due_time: '09:00:00', status: 'IN_PROGRESS', version: 2 }), summary('f', { due_date: '2026-12-11', due_time: '09:00:00' }),
  ];
  const grouped = groupOpenTasks(rows, '2026-12-11');
  expect(grouped.map(({ group, tasks }) => [group, tasks.map((row) => row.occurrence_id)])).toEqual([
    ['PAST', ['g', 'd']], ['TODAY', ['b', 'f', 'a']], ['NEXT', ['e']], ['UNDATED', ['c']],
  ]);
  expect(grouped[1].tasks[1].status).toBe('IN_PROGRESS');
  expect(groupOpenTasks([], '2026-12-11')).toEqual([]);
});

test('S24-I the turns ahead of a repeating chore are one line, its next; today, what is behind and what was started stay lines of their own', () => {
  const turn = (id: string, due_date: string, extra: Partial<TaskSummary> = {}) => summary(id, { task_id: 'dishes', due_date, repeating: true, ...extra });
  const rows = [
    // Out of order: the next is the earliest, not the first read. A server before migration 47 gives them all.
    turn('d3', '2026-12-14'), turn('d1', '2026-12-12'), turn('d2', '2026-12-13'), turn('today', '2026-12-11'), turn('late', '2026-12-10'),
    turn('started', '2026-12-13', { status: 'IN_PROGRESS' }),
    summary('w1', { task_id: 'trash', due_date: '2026-12-12', due_time: '08:00:00', repeating: true }), summary('w2', { task_id: 'trash', due_date: '2026-12-15', repeating: true }),
    // Done just once, or no longer repeating: every day it has is listed.
    summary('one', { due_date: '2026-12-13' }), summary('s1', { task_id: 'stopped', due_date: '2026-12-14' }), summary('s2', { task_id: 'stopped', due_date: '2026-12-15' }),
    summary('none', { due_date: null, repeating: true }),
  ];
  expect(groupOpenTasks(rows, '2026-12-11').map(({ group, tasks }) => [group, tasks.map((row) => row.occurrence_id)])).toEqual([
    ['PAST', ['late']], ['TODAY', ['today']], ['NEXT', ['one', 'started', 's1', 's2']], ['UNDATED', ['none']], ['REPEATS', ['w1', 'd1']],
  ]);
});

test('S24-I the line says how often, when it is next and whose turn that is; without the rhythm it still says it repeats', () => {
  const names = new Map([['mom', '엄마']]);
  const next = summary('o', { due_date: '2026-12-12', due_time: '19:30:00', repeating: true, assignees: ['mom'], rhythm: { frequency: 'WEEKLY', interval: 1, weekdays: [6, 3], day_of_month: null, end_date: null } });
  expect(repeatRowDetail(next, 'me', '2026-12-11', names)).toBe('매주 수·토 · 다음 내일 19:30 · 담당 엄마');
  expect(repeatRowDetail({ ...next, due_time: null, assignees: [], priority: 'HIGH', rhythm: { frequency: 'DAILY', interval: 2 } }, 'me', '2026-12-11', names))
    .toBe('2일마다 · 다음 내일 · 담당자 없음 · 우선순위 높음');
  expect(repeatRowDetail({ ...next, rhythm: undefined }, 'me', '2026-12-11', names)).toBe('반복 · 다음 내일 19:30 · 담당 엄마');
});

const past = (extra: Partial<TaskHistoryRow> = {}): TaskHistoryRow => ({
  occurrence_id: 'o', task_id: 't', title: '설거지', picture: null, status: 'DONE', day: '2026-12-10', ended_at: '2026-12-10T10:10:00.123456+00:00', ended_by: 'me',
  next_due_date: null, ...extra,
});
test('S24-F a past chore says when and by whom it was done, or that it was passed over, by whom if anybody, and when it is next', () => {
  const names = new Map([['mom', '엄마']]);
  const today = '2026-12-11';
  expect(taskHistoryDetail(past(), 'me', today, names)).toBe('오후 7시 10분 · 나');
  // The clock of the household, not of the server: 23:05 there is the next morning here.
  expect(taskHistoryDetail(past({ ended_at: '2026-12-10T23:05:00Z', ended_by: 'mom' }), 'me', today, names)).toBe('오전 8시 5분 · 엄마');
  expect(taskHistoryDetail(past({ ended_by: null }), 'me', today, names)).toBe('오후 7시 10분 · 탈퇴한 구성원');
  const passed = past({ status: 'SKIPPED', ended_by: null });
  expect(taskHistoryDetail(passed, 'me', today, names)).toBe('넘어갔어요');
  expect(taskHistoryDetail({ ...passed, next_due_date: '2026-12-11' }, 'me', today, names)).toBe('넘어갔어요 · 다음은 오늘');
  expect(taskHistoryDetail({ ...passed, ended_by: 'mom', next_due_date: '2027-01-02' }, 'me', today, names)).toBe('넘겼어요 · 엄마 · 다음은 2027년 1월 2일 (토)');
  expect(groupTaskHistory([past({ occurrence_id: '1' }), past({ occurrence_id: '2' }), past({ occurrence_id: '3', day: '2026-12-08' })])
    .map(({ day, rows }) => [day, rows.map((row) => row.occurrence_id)])).toEqual([['2026-12-10', ['1', '2']], ['2026-12-08', ['3']]]);
  expect(groupTaskHistory([])).toEqual([]);
});

test('S24-F the history is read a page at a time by day, moment and id as the server gave them; before migration 46 it says so', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => past({ occurrence_id: `o${i}` }));
  rpc().mockResolvedValueOnce({ data: rows, error: null } as never);
  const page = await listTaskHistory({ householdId: 'home', kind: 'ALL' });
  expect(rpc()).toHaveBeenLastCalledWith('list_task_history', { p_household_id: 'home', p_kind: 'ALL', p_before_day: null, p_before_at: null, p_before_id: null, p_limit: 50 });
  // The whole moment, to the microsecond: a shorter one would show a row twice or leave one out.
  expect(page).toEqual({ rows, next: { day: '2026-12-10', at: '2026-12-10T10:10:00.123456+00:00', id: 'o49' } });
  rpc().mockResolvedValueOnce({ data: rows.slice(1), error: null } as never);
  expect((await listTaskHistory({ householdId: 'home', kind: 'SKIPPED', after: page.next })).next).toBeNull();
  expect(rpc()).toHaveBeenLastCalledWith('list_task_history', { p_household_id: 'home', p_kind: 'SKIPPED', p_before_day: '2026-12-10', p_before_at: '2026-12-10T10:10:00.123456+00:00', p_before_id: 'o49', p_limit: 50 });
  rpc().mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'not found' } } as never);
  const missing = await listTaskHistory({ householdId: 'home', kind: 'ALL' }).catch((error: unknown) => error);
  expect(taskHistoryErrorMessage(missing)).toBe("'지난 기록'은 서버 업데이트 뒤에 볼 수 있어요. '할 것'은 그대로 쓸 수 있어요.");
  expect(taskHistoryErrorMessage({ code: '42501' })).toBe(taskErrorMessage({ code: '42501' }));
});

test('S24-F passing over: the errors say what to do, and an older server that does not know it is told from a wrong value', () => {
  const invalid = { code: '22023', message: 'VALIDATION_ERROR' };
  expect(taskActionErrorMessage('SKIP', invalid)).toBe("'이번엔 넘어가기'는 서버 업데이트 뒤에 쓸 수 있어요.");
  expect(taskActionErrorMessage('COMPLETE', invalid)).toBe('입력값을 다시 확인해 주세요.');
  expect(taskActionErrorMessage('SKIP', { code: 'PT409', message: 'ALREADY_SKIPPED' })).toBe('이미 넘어간 집안일이에요. 최신 상태를 확인해 주세요.');
  expect(taskErrorMessage({ code: 'PT409', message: 'NEXT_TURN_CAME' })).toBe("다음 차례가 이미 와서 할 것으로 되돌릴 수 없어요. 했다면 '사실 했어요'를 눌러 주세요.");
  expect(statusText({ status: 'SKIPPED', overdue: false })).toBe('넘어감');
});

test('TC-012 progress: N/A without steps, done of total otherwise, and rows show it', () => {
  expect(progressText({ step_count: 0, done_step_count: 0 })).toBe('');
  expect(progressText({ step_count: 5, done_step_count: 2 })).toBe('단계 2/5');
  expect(stepsRemaining({ step_count: 5, done_step_count: 2 })).toBe(3);
  expect(taskRowDetail(summary('o', { step_count: 3, done_step_count: 1, status: 'IN_PROGRESS' }), 'me', '2026-12-11'))
    .toBe('오늘 · 진행 중 · 단계 1/3 · 담당 나');
  expect(validateStepDraft({ title: ' ', description: '', assignee: null })).toEqual({ title: '단계 이름은 1~100자로 입력해 주세요.' });
  expect(validateStepDraft({ title: '📌'.repeat(100), description: '가'.repeat(1000), assignee: null })).toEqual({});
  expect(validateStepDraft({ title: '창문', description: '가'.repeat(1001), assignee: null })).toEqual({ description: '단계 설명은 1000자 이하로 입력해 주세요.' });
  expect(moveStep(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
  expect(moveStep(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
  expect(moveStep(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c']);
  expect(moveStep(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c']);
});

test('step history and errors read as next steps', () => {
  const at = '2026-12-11T00:30:00Z';
  expect(describeTaskEvent({ id: 1, actor_id: 'me', kind: 'STEP_ADDED', detail: { step_id: 's', title: '창문 닦기' }, created_at: at }, 'me'))
    .toBe("단계 추가 '창문 닦기' · 나 · 12월 11일 09:30");
  expect(describeTaskEvent({ id: 2, actor_id: 'me', kind: 'STEP_UPDATED', detail: { step_id: 's', title: '창문', fields: ['title', 'assignee'] }, created_at: at }, 'me'))
    .toBe("단계 수정 '창문' (이름·담당) · 나 · 12월 11일 09:30");
  expect(describeTaskEvent({ id: 3, actor_id: 'me', kind: 'STARTED', detail: { from: 'READY', to: 'IN_PROGRESS', step_id: 's' }, created_at: at }, 'me'))
    .toBe('시작 (첫 단계 완료) · 나 · 12월 11일 09:30');
  expect(describeTaskEvent({ id: 4, actor_id: 'admin-123456', kind: 'UNASSIGNED', detail: { user_id: 'leaver-12345', step_id: 's' }, created_at: at }, 'me'))
    .toBe('구성원 leaver-1 단계 담당 해제 (가족 공간에서 나감) · 구성원 admin-12 · 12월 11일 09:30');
  expect(describeTaskEvent({ id: 5, actor_id: 'me', kind: 'STEPS_REORDERED', detail: { step_ids: ['a'] }, created_at: at }, 'me'))
    .toBe('단계 순서 변경 · 나 · 12월 11일 09:30');
  const messages = ['STEPS_REMAINING', 'PARENT_DONE', 'STEP_ALREADY_DONE', 'STEP_DONE', 'STEPS_CHANGED', 'STEP_CHANGED'].map((message) =>
    taskErrorMessage({ code: 'PT409', message }));
  expect(messages).toEqual([
    '아직 끝나지 않은 단계가 있어요. 단계를 모두 끝낸 뒤 집안일을 완료해 주세요.',
    '완료된 집안일의 단계는 바꿀 수 없어요. 집안일의 완료를 취소한 뒤 다시 시도해 주세요.',
    '이미 완료된 단계예요. 최신 상태를 확인해 주세요.',
    '완료한 단계는 완료를 취소한 뒤 수정해 주세요.',
    '다른 가족이 단계를 추가하거나 삭제했어요. 최신 순서를 불러왔으니 다시 바꿔 주세요.',
    '다른 가족이 먼저 이 단계를 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.',
  ]);
  expect(taskErrorMessage({ code: '22023', message: 'STEP_LIMIT' })).toBe('단계는 50개까지 만들 수 있어요.');
  expect(taskErrorMessage({ code: 'PT404', message: 'STEP_NOT_FOUND' })).toBe('단계를 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.');
});

test('step commands send trimmed values, the order and the request id', async () => {
  rpc().mockResolvedValue({ data: { step_id: 's' }, error: null } as never);
  await addTaskStep({ householdId: 'home', occurrenceId: 'o', title: ' 창문 ', description: ' ', assignee: null }, 'r1');
  expect(rpc()).toHaveBeenLastCalledWith('add_task_step', {
    p_request_id: 'r1', p_household_id: 'home', p_occurrence_id: 'o', p_title: '창문', p_description: null, p_assignee: null,
  });
  await updateTaskStep({ householdId: 'home', stepId: 's', expectedVersion: 2, title: '창문', description: '거실', assignee: 'm' }, 'r2');
  expect(rpc()).toHaveBeenLastCalledWith('update_task_step', {
    p_request_id: 'r2', p_household_id: 'home', p_step_id: 's', p_expected_version: 2, p_title: '창문', p_description: '거실', p_assignee: 'm',
  });
  await changeTaskStep({ householdId: 'home', stepId: 's', action: 'REOPEN' }, 'r3');
  expect(rpc()).toHaveBeenLastCalledWith('change_task_step', { p_request_id: 'r3', p_household_id: 'home', p_step_id: 's', p_action: 'REOPEN' });
  await deleteTaskStep({ householdId: 'home', stepId: 's', expectedVersion: 3 }, 'r4');
  expect(rpc()).toHaveBeenLastCalledWith('delete_task_step', { p_request_id: 'r4', p_household_id: 'home', p_step_id: 's', p_expected_version: 3 });
  await reorderTaskSteps({ householdId: 'home', occurrenceId: 'o', stepIds: ['b', 'a'] }, 'r5');
  expect(rpc()).toHaveBeenLastCalledWith('reorder_task_steps', { p_request_id: 'r5', p_household_id: 'home', p_occurrence_id: 'o', p_step_ids: ['b', 'a'] });
  rpc().mockResolvedValueOnce({ data: null, error: null } as never);
  await expect(listTaskSteps('home', 'o')).resolves.toEqual([]);
  expect(rpc()).toHaveBeenLastCalledWith('list_task_steps', { p_household_id: 'home', p_occurrence_id: 'o' });
});
