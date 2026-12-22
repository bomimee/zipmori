import type { ReactElement } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listHouseholdMembers, type HouseholdMember } from '@/features/household/household';
import { getStickerBook, parseStickerBook } from '@/features/stickers/stickers';
import { TaskSteps } from '../TaskSteps';
import {
  addTaskStep, changeTaskStatus, changeTaskStep, createTaskRequestId, deleteTaskStep, getTask, listTaskSteps, reorderTaskSteps, updateTaskStep,
  type Task, type TaskStep,
} from '../tasks';

// Real Reusables components; only the Supabase API boundary is replaced by an in-memory household.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../tasks', () => ({
  ...jest.requireActual('../tasks'),
  getTask: jest.fn(), changeTaskStatus: jest.fn(), createTaskRequestId: jest.fn(), listTaskSteps: jest.fn(), addTaskStep: jest.fn(),
  updateTaskStep: jest.fn(), changeTaskStep: jest.fn(), deleteTaskStep: jest.fn(), reorderTaskSteps: jest.fn(),
}));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholdMembers: jest.fn() }));
jest.mock('@/features/stickers/stickers', () => ({ ...jest.requireActual('@/features/stickers/stickers'), getStickerBook: jest.fn() }));

const member = (user_id: string, role: HouseholdMember['role'], joined_at: string): HouseholdMember => ({ household_id: 'home', user_id, role, joined_at });
const task = (extra: Partial<Task> = {}): Task => ({
  occurrence_id: 'occ', task_id: 'task-occ', title: '분리수거', priority: 'NORMAL', due_date: '2026-12-11', due_time: null, status: 'READY',
  overdue: false, assignees: ['me-account'], item_id: null, version: 1, updated_at: '2026-12-11T00:00:00Z', description: null, notify: true,
  item_name: null, started_at: null, started_by: null, completed_at: null, completed_by: null, created_by: 'me-account',
  created_at: '2026-12-11T00:00:00Z', step_count: 0, done_step_count: 0, repeating: false, repeat: null, ...extra,
});
const step = (id: string, title: string, extra: Partial<TaskStep> = {}): TaskStep => ({
  id, title, description: null, assignee_id: null, step_position: 0, completed_at: null, completed_by: null, version: 1, ...extra,
});
const doneAt = '2026-12-11T01:00:00Z';
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);
const open = (onBack = jest.fn(), onClose = jest.fn()) => show(<TaskSteps householdId="home" occurrenceId="occ" onBack={onBack} onClose={onClose} />);

// What the server holds: each read returns the latest copy, counts included.
let store: { task: Task; steps: TaskStep[] };
const renumber = () => { store.steps = store.steps.map((entry, index) => ({ ...entry, step_position: index + 1 })); };
const setStep = (id: string, change: Partial<TaskStep>) => {
  store.steps = store.steps.map((entry) => (entry.id === id ? { ...entry, ...change, version: entry.version + 1 } : entry));
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  store = { task: task(), steps: [] };
  let request = 0;
  jest.mocked(createTaskRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(listHouseholdMembers).mockResolvedValue([member('other-account-id', 'ADMIN', '2026-01-01T00:00:00Z'), member('me-account', 'MEMBER', '2026-02-01T00:00:00Z')]);
  jest.mocked(getTask).mockImplementation(async () => ({
    ...store.task, step_count: store.steps.length, done_step_count: store.steps.filter((entry) => entry.completed_at).length,
  }));
  jest.mocked(listTaskSteps).mockImplementation(async () => store.steps.map((entry) => ({ ...entry })));
  jest.mocked(addTaskStep).mockImplementation(async (input) => {
    const id = `new-${store.steps.length + 1}`;
    store.steps.push(step(id, input.title.trim(), { description: input.description.trim() || null, assignee_id: input.assignee }));
    renumber();
    return { step_id: id } as never;
  });
  jest.mocked(updateTaskStep).mockImplementation(async (input) => {
    setStep(input.stepId, { title: input.title.trim(), description: input.description.trim() || null, assignee_id: input.assignee });
    return {} as never;
  });
  jest.mocked(changeTaskStep).mockImplementation(async ({ stepId, action }) => {
    const completing = action === 'COMPLETE';
    setStep(stepId, { completed_at: completing ? doneAt : null, completed_by: completing ? 'me-account' : null });
    if (completing && store.task.status === 'READY') store.task = { ...store.task, status: 'IN_PROGRESS', started_at: doneAt, started_by: 'me-account' };
    return {} as never;
  });
  jest.mocked(reorderTaskSteps).mockImplementation(async ({ stepIds }) => {
    store.steps = stepIds.map((id) => store.steps.find((entry) => entry.id === id)!);
    renumber();
    return {} as never;
  });
  jest.mocked(deleteTaskStep).mockImplementation(async ({ stepId }) => {
    store.steps = store.steps.filter((entry) => entry.id !== stepId);
    renumber();
    return {} as never;
  });
  jest.mocked(changeTaskStatus).mockImplementation(async () => {
    store.task = { ...store.task, status: 'DONE', completed_at: doneAt, completed_by: 'me-account' };
    return {} as never;
  });
});
afterEach(() => { jest.restoreAllMocks(); });

test('TSK-004 shows no progress until a step exists, adds steps for the parent assignees or one member, and validates the name', async () => {
  store.task = task({ assignees: ['me-account', 'other-account-id'] });
  const onBack = jest.fn();
  await open(onBack);
  expect(await screen.findByText('아직 단계가 없어요. 단계를 추가하면 진행률이 보여요.')).toBeTruthy();
  expect(await screen.findByRole('radio', { name: '상위 담당과 같음 (나 외 1명)', checked: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '단계 추가' }));
  expect(screen.getByText('단계 이름은 1~100자로 입력해 주세요.')).toBeTruthy();
  expect(addTaskStep).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText('새 단계 이름'), ' 창문 닦기 ');
  await fireEvent.press(screen.getByRole('button', { name: '단계 추가' }));
  expect(await screen.findByText("'창문 닦기' 단계를 추가했어요.")).toBeTruthy();
  expect(screen.getByText('진행률: 0/1 단계 완료')).toBeTruthy();
  expect(screen.getByRole('header', { name: '1. 창문 닦기' })).toBeTruthy();
  expect(screen.getByText('진행 전 · 담당: 상위 담당 (나 외 1명)')).toBeTruthy();
  expect(screen.getByLabelText('새 단계 이름').props.value).toBe('');

  await fireEvent.changeText(screen.getByLabelText('새 단계 이름'), '바닥 닦기');
  await fireEvent.press(await screen.findByRole('radio', { name: '구성원 other-ac' }));
  await fireEvent.changeText(screen.getByLabelText('단계 설명 (선택)'), '물걸레');
  await fireEvent.press(screen.getByRole('button', { name: '단계 추가' }));
  expect(await screen.findByText('진행률: 0/2 단계 완료')).toBeTruthy();
  expect(screen.getByText('진행 전 · 담당: 구성원 other-ac')).toBeTruthy();
  expect(screen.getByText('물걸레')).toBeTruthy();
  expect(jest.mocked(addTaskStep).mock.calls).toEqual([
    [{ householdId: 'home', occurrenceId: 'occ', title: ' 창문 닦기 ', description: '', assignee: null }, 'request-1'],
    [{ householdId: 'home', occurrenceId: 'occ', title: '바닥 닦기', description: '물걸레', assignee: 'other-account-id' }, 'request-2'],
  ]);
  await fireEvent.press(screen.getByRole('button', { name: '할 일 상세로 돌아가기' }));
  expect(onBack).toHaveBeenCalled();
});

test('TC-012 finishing every step only offers to complete the task, and a completed task freezes its steps', async () => {
  store.steps = [step('a', '창문 닦기'), step('b', '바닥 닦기')];
  renumber();
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: '창문 닦기 완료' }));
  expect(await screen.findByText("'창문 닦기' 단계를 완료했어요.")).toBeTruthy();
  expect(screen.getByText('진행률: 1/2 단계 완료')).toBeTruthy();
  expect(screen.getByText('할 일 상태: 진행 중')).toBeTruthy();
  expect(screen.getByText('완료 · 12월 11일 10:00 · 나 · 담당: 상위 담당 (나)')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '창문 닦기 수정' })).toBeNull();
  expect(screen.getByText('완료한 단계는 완료를 취소한 뒤 수정할 수 있어요.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '창문 닦기 완료 취소' }));
  expect(await screen.findByText("'창문 닦기' 단계의 완료를 취소했어요.")).toBeTruthy();
  expect(screen.getByText('진행률: 0/2 단계 완료')).toBeTruthy();
  expect(screen.getByText('할 일 상태: 진행 중')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '창문 닦기 완료' }));
  await fireEvent.press(await screen.findByRole('button', { name: '바닥 닦기 완료' }));
  expect(await screen.findByRole('header', { name: '모든 단계를 마쳤어요' })).toBeTruthy();
  expect(screen.getByText('진행률: 2/2 단계 완료')).toBeTruthy();
  expect(screen.getByText('할 일 상태: 진행 중')).toBeTruthy();
  expect(changeTaskStatus).not.toHaveBeenCalled();

  // S21-C: finishing the task from its steps adds the family hearts too (synthetic: today's tenth, so today is full).
  jest.mocked(getStickerBook).mockResolvedValue(parseStickerBook({ hearts: 12, today: 10, daily_limit: 10, stickers: [] }));
  await fireEvent.press(screen.getByRole('button', { name: '할 일 완료' }));
  expect(await screen.findByText("'분리수거'을(를) 완료했어요. 오늘 모을 수 있는 하트 10개를 다 모았어요.")).toBeTruthy();
  expect(changeTaskStatus).toHaveBeenCalledWith({ householdId: 'home', occurrenceId: 'occ', action: 'COMPLETE' }, 'request-5');
  expect(screen.getByText('완료된 할 일이에요. 단계를 바꾸려면 할 일 상세에서 완료를 취소해 주세요.')).toBeTruthy();
  expect(screen.queryByRole('header', { name: '모든 단계를 마쳤어요' })).toBeNull();
  for (const name of ['창문 닦기 완료 취소', '창문 닦기 삭제', '바닥 닦기 위로']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByLabelText('새 단계 이름')).toBeNull();
  expect(jest.mocked(changeTaskStep).mock.calls.map(([input, request]) => [input.stepId, input.action, request])).toEqual([
    ['a', 'COMPLETE', 'request-1'], ['a', 'REOPEN', 'request-2'], ['a', 'COMPLETE', 'request-3'], ['b', 'COMPLETE', 'request-4'],
  ]);
});

test('TSK004 reorders with the whole order, explains a delete before it happens, and re-reads after a change elsewhere', async () => {
  store.steps = [step('a', '창문 닦기'), step('b', '바닥 닦기', { completed_at: doneAt, completed_by: 'me-account' }), step('c', '쓰레기 버리기', { version: 2 })];
  renumber();
  await open();
  expect(await screen.findByRole('button', { name: '창문 닦기 위로' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '쓰레기 버리기 아래로' })).toBeDisabled();
  await fireEvent.press(screen.getByRole('button', { name: '쓰레기 버리기 위로' }));
  expect(await screen.findByText("'쓰레기 버리기' 단계를 위로 옮겼어요.")).toBeTruthy();
  expect(reorderTaskSteps).toHaveBeenLastCalledWith({ householdId: 'home', occurrenceId: 'occ', stepIds: ['a', 'c', 'b'] }, 'request-1');
  expect(screen.getByRole('header', { name: '2. 쓰레기 버리기' })).toBeTruthy();

  jest.mocked(reorderTaskSteps).mockImplementationOnce(async () => {
    store.steps.push(step('d', '환기', { completed_at: doneAt, completed_by: 'other-account-id' }));
    renumber();
    throw { code: 'PT409', message: 'STEPS_CHANGED' };
  });
  await fireEvent.press(screen.getByRole('button', { name: '창문 닦기 아래로' }));
  expect(await screen.findByText('다른 가족이 단계를 추가하거나 삭제했어요. 최신 순서를 불러왔으니 다시 바꿔 주세요.')).toBeTruthy();
  expect(await screen.findByRole('header', { name: '4. 환기' })).toBeTruthy();
  expect(screen.getByRole('header', { name: '1. 창문 닦기' })).toBeTruthy();
  expect(screen.getByText('완료 · 12월 11일 10:00 · 구성원 other-ac · 담당: 상위 담당 (나)')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '쓰레기 버리기 삭제' }));
  expect(screen.getByText("'쓰레기 버리기' 단계를 삭제할까요? 삭제하면 진행률이 2/3 단계가 돼요.")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '삭제 취소' }));
  expect(screen.queryByRole('button', { name: '삭제 확정' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '쓰레기 버리기 삭제' }));
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  expect(await screen.findByText("'쓰레기 버리기' 단계를 삭제했어요.")).toBeTruthy();
  expect(deleteTaskStep).toHaveBeenCalledWith({ householdId: 'home', stepId: 'c', expectedVersion: 2 }, 'request-3');
  expect(screen.getByText('진행률: 2/3 단계 완료')).toBeTruthy();
  expect(screen.getByRole('header', { name: '3. 환기' })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '창문 닦기 삭제' }));
  expect(screen.getByText("'창문 닦기' 단계를 삭제할까요? 삭제하면 진행률이 2/2 단계가 돼요. 남은 단계가 모두 완료 상태가 돼요.")).toBeTruthy();
});

test('TSK004_BTN_EditStep saves with the stored version, shows a departed assignee, and a task completed elsewhere freezes the steps', async () => {
  store.steps = [step('a', '창문 닦기', { assignee_id: 'left-account', description: '거실', version: 3 }), step('b', '바닥 닦기')];
  renumber();
  await open();
  expect(await screen.findByText('진행 전 · 담당: 구성원 left-acc')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '창문 닦기 수정' }));
  expect(await screen.findByRole('radio', { name: '구성원 left-acc (가족 공간에서 나감)', checked: true })).toBeTruthy();
  expect(screen.queryByLabelText('새 단계 이름')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('단계 이름'), '창문 안팎 닦기');
  await fireEvent.press(screen.getByRole('radio', { name: '상위 담당과 같음 (나)' }));
  await fireEvent.press(screen.getByRole('button', { name: '단계 저장' }));
  expect(await screen.findByText("'창문 안팎 닦기' 단계를 저장했어요.")).toBeTruthy();
  expect(updateTaskStep).toHaveBeenCalledWith({
    householdId: 'home', stepId: 'a', expectedVersion: 3, title: '창문 안팎 닦기', description: '거실', assignee: null,
  }, 'request-1');
  expect(screen.getAllByText('진행 전 · 담당: 상위 담당 (나)')).toHaveLength(2);

  jest.mocked(updateTaskStep).mockImplementationOnce(async () => {
    setStep('b', { title: '바닥 물걸레' });
    throw { code: 'PT409', message: 'STEP_CHANGED' };
  });
  await fireEvent.press(screen.getByRole('button', { name: '바닥 닦기 수정' }));
  await fireEvent.changeText(await screen.findByLabelText('단계 이름'), '바닥 쓸기');
  await fireEvent.press(screen.getByRole('button', { name: '단계 저장' }));
  expect(await screen.findByText('다른 가족이 먼저 이 단계를 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(await screen.findByRole('header', { name: '2. 바닥 물걸레' })).toBeTruthy();
  expect(screen.queryByLabelText('단계 이름')).toBeNull();

  jest.mocked(changeTaskStep).mockImplementationOnce(async () => {
    store.task = { ...store.task, status: 'DONE', completed_at: doneAt, completed_by: 'other-account-id' };
    throw { code: 'PT409', message: 'PARENT_DONE' };
  });
  await fireEvent.press(screen.getByRole('button', { name: '바닥 물걸레 완료' }));
  expect(await screen.findByText('완료된 할 일의 단계는 바꿀 수 없어요. 할 일의 완료를 취소한 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(await screen.findByText('완료된 할 일이에요. 단계를 바꾸려면 할 일 상세에서 완료를 취소해 주세요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '바닥 물걸레 완료' })).toBeNull();
});

test('S22-J an open step form keeps what was typed when the app comes back, and starts again from a step changed elsewhere', async () => {
  const returns: ((state: AppStateStatus) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
    returns.push(handler);
    return { remove: jest.fn() };
  });
  const comeBack = () => act(async () => { returns.forEach((handler) => handler('active')); });
  store.steps = [step('a', '창문 닦기')];
  renumber();
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: '창문 닦기 수정' }));
  await fireEvent.changeText(await screen.findByLabelText('단계 이름'), '창문 안팎 닦기');

  // Nothing changed meanwhile: the steps are read again and the typing stays.
  await comeBack();
  expect(screen.getByLabelText('단계 이름').props.value).toBe('창문 안팎 닦기');

  // Someone else renamed it: the form starts from their copy, so no save goes out on a version it never showed.
  setStep('a', { title: '창문 물청소' });
  await comeBack();
  expect(await screen.findByDisplayValue('창문 물청소')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '단계 저장' }));
  expect(updateTaskStep).toHaveBeenLastCalledWith(expect.objectContaining({ stepId: 'a', expectedVersion: 2, title: '창문 물청소' }), expect.any(String));
});

test('TSK-004 stops adding at the step limit, retries a failed read, and leaves a task deleted elsewhere', async () => {
  store.steps = Array.from({ length: 50 }, (_, index) => step(`s${index}`, `단계 ${index + 1}`));
  renumber();
  jest.mocked(listTaskSteps).mockRejectedValueOnce(new Error('offline'));
  const onClose = jest.fn();
  await open(jest.fn(), onClose);
  await fireEvent.press(await screen.findByRole('button', { name: '다시 시도' }));
  expect(await screen.findByText('단계는 50개까지 만들 수 있어요. 더 나누려면 다른 단계를 먼저 정리해 주세요.')).toBeTruthy();
  expect(screen.getByText('진행률: 0/50 단계 완료')).toBeTruthy();
  expect(screen.queryByLabelText('새 단계 이름')).toBeNull();

  jest.mocked(getTask).mockRejectedValue({ code: 'PT404', message: 'NOT_FOUND' });
  jest.mocked(changeTaskStep).mockRejectedValueOnce({ code: 'PT404', message: 'NOT_FOUND' });
  await fireEvent.press(screen.getByRole('button', { name: '단계 1 완료' }));
  expect(await screen.findByText('할 일을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '할 일 목록으로' }));
  expect(onClose).toHaveBeenCalled();
});
