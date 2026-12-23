import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { addDays, addMonths, dayInWords, householdToday, monthStart } from '@/shared/dates';
import { TaskRepeat } from '../TaskRepeat';
import { previewTaskRepeat, setTaskRepeat, type RepeatDraft, type TaskRepeat as Rule } from '../repeat';
import { createTaskRequestId, formatDue, getTask, type Task } from '../tasks';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../tasks', () => ({ ...jest.requireActual('../tasks'), getTask: jest.fn(), createTaskRequestId: jest.fn() }));
jest.mock('../repeat', () => ({ ...jest.requireActual('../repeat'), setTaskRepeat: jest.fn(), previewTaskRepeat: jest.fn() }));

// 2027-03-01 is a Monday.
const start = '2027-03-01';
const task = (extra: Partial<Task> = {}): Task => ({
  occurrence_id: 'occ', task_id: 'task-occ', title: '분리수거', priority: 'NORMAL', due_date: start, due_time: '20:00:00', status: 'READY',
  overdue: false, assignees: ['me-account', 'other-account-id'], item_id: null, version: 3, updated_at: '2026-12-11T00:00:00Z', description: null,
  notify: true, item_name: null, started_at: null, started_by: null, completed_at: null, completed_by: null, created_by: 'me-account',
  created_at: '2026-12-11T00:00:00Z', step_count: 0, done_step_count: 0, repeating: false, repeat: null, ...extra,
});
const rule = (extra: Partial<Rule> = {}): Rule => ({
  rule_id: 'rule-1', frequency: 'WEEKLY', interval: 2, weekdays: [1, 4], day_of_month: null, starts_on: '2027-02-15', end_date: '2027-12-31',
  notify_before: 1, active: true, scheduled_date: start, ...extra,
});
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);
const open = (handlers: { onSaved?: () => void; onCancel?: () => void; onClose?: () => void } = {}, startEnabled = false) =>
  show(<TaskRepeat householdId="home" occurrenceId="occ" startEnabled={startEnabled} onSaved={handlers.onSaved ?? jest.fn()}
    onCancel={handlers.onCancel ?? jest.fn()} onClose={handlers.onClose ?? jest.fn()} />);
const draft = (extra: Partial<RepeatDraft> = {}): RepeatDraft => ({
  enabled: true, frequency: 'WEEKLY', interval: '1', weekdays: [1], dayOfMonth: '1', endType: 'NEVER', endDate: '', notifyBefore: '0', ...extra,
});
const save = () => fireEvent.press(screen.getByRole('button', { name: '저장' }));

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createTaskRequestId).mockImplementation(() => `request-${++request}`);
});
afterEach(() => { jest.restoreAllMocks(); });

test('TSK-005 starts off from the occurrence date and shows only the fields of the chosen frequency', async () => {
  jest.mocked(getTask).mockResolvedValue(task());
  await open();
  expect(await screen.findByRole('header', { name: '반복 설정' })).toBeTruthy();
  expect(screen.getByText(`시작: ${formatDue(start, '20:00:00')} (이 회차)`)).toBeTruthy();
  expect(screen.getByRole('radio', { name: '반복 안 함', checked: true })).toBeTruthy();
  expect(screen.queryByRole('radio', { name: '매주' })).toBeNull();
  await save();
  expect(screen.getByText('반복 사용을 고르면 규칙을 저장할 수 있어요.')).toBeTruthy();
  expect(setTaskRepeat).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('radio', { name: '반복 사용' }));
  expect(screen.queryByText('반복 사용을 고르면 규칙을 저장할 수 있어요.')).toBeNull();
  expect(screen.getByRole('radio', { name: '매주', checked: true })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: '월', checked: true })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: '화', checked: false })).toBeTruthy();
  expect(screen.getByLabelText('반복 간격 (주마다, 1~365)').props.value).toBe('1');
  expect(screen.getByRole('radio', { name: '종료 없음', checked: true })).toBeTruthy();
  expect(screen.queryByLabelText('종료일 (예: 2027-12-31)')).toBeNull();
  expect(screen.getByText('배정 방식: 고정 · 담당 나 외 1명 · 20:00')).toBeTruthy();
  expect(screen.getByText('규칙: 매주 월')).toBeTruthy();

  await fireEvent.press(screen.getByRole('radio', { name: '매월' }));
  expect(screen.queryByRole('checkbox', { name: '월' })).toBeNull();
  expect(screen.getByLabelText('반복할 날짜 (1~31일)').props.value).toBe('1');
  expect(screen.getByLabelText('반복 간격 (개월마다, 1~365)')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('반복할 날짜 (1~31일)'), '31');
  expect(screen.getByText('그날이 없는 달은 말일에 만들고, 다음 달은 다시 31일에 만들어요.')).toBeTruthy();
  expect(screen.getByText('규칙: 매월 31일 (없는 날은 그달 말일)')).toBeTruthy();

  await fireEvent.press(screen.getByRole('radio', { name: '매일' }));
  expect(screen.queryByLabelText('반복할 날짜 (1~31일)')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('반복 간격 (일마다, 1~365)'), '3');
  await fireEvent.press(screen.getByRole('radio', { name: '종료일 지정' }));
  // S23-A: an end some months away is one press; the calendar offers no day before today.
  await fireEvent.press(screen.getByRole('button', { name: '종료일 달력 열기' }));
  await fireEvent.press(screen.getByRole('button', { name: '종료일 달력: 이전 달' }));
  const lastMonth = addMonths(monthStart(householdToday()), -1);
  expect(screen.getByRole('button', { name: dayInWords(lastMonth, householdToday()) }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: '종료일: 6개월 뒤' }));
  expect(screen.getByLabelText('종료일 (예: 2027-12-31)').props.value).toBe(addMonths(householdToday(), 6));
  await fireEvent.changeText(screen.getByLabelText('종료일 (예: 2027-12-31)'), '2027-03-31');
  expect(screen.getByText('규칙: 3일마다 · 2027년 3월 31일까지')).toBeTruthy();
});

test('TSK005_Validation blocks a zero interval, no weekday, a day out of range, a bad or early end and a long reminder', async () => {
  jest.mocked(getTask).mockResolvedValue(task());
  await open({}, true);
  expect(await screen.findByRole('radio', { name: '반복 사용', checked: true })).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('반복 간격 (주마다, 1~365)'), '0');
  await fireEvent.press(screen.getByRole('checkbox', { name: '월' }));
  await fireEvent.press(screen.getByRole('radio', { name: '종료일 지정' }));
  await fireEvent.changeText(screen.getByLabelText('종료일 (예: 2027-12-31)'), '2027-02-30');
  await fireEvent.changeText(screen.getByLabelText('미리 알림 (며칠 전, 0~30)'), '31');
  expect(screen.queryByText(/^규칙: /)).toBeNull();
  await save();
  for (const message of ['반복 간격은 1~365 사이의 숫자로 입력해 주세요.', '매주 반복은 요일을 1개 이상 골라 주세요.',
    '종료일을 2026-12-31 형식으로 입력해 주세요.', '미리 알림은 0~30일 사이로 입력해 주세요.']) {
    expect(screen.getByText(message)).toBeTruthy();
  }
  await fireEvent.changeText(screen.getByLabelText('종료일 (예: 2027-12-31)'), '2027-02-28');
  await fireEvent.press(screen.getByRole('radio', { name: '매월' }));
  await fireEvent.changeText(screen.getByLabelText('반복할 날짜 (1~31일)'), '32');
  await fireEvent.press(screen.getByRole('button', { name: '예정일 보기' }));
  expect(screen.getByText('종료일은 시작일(2027-03-01) 이후로 골라 주세요.')).toBeTruthy();
  expect(screen.getByText('반복할 날짜는 1~31일 사이로 입력해 주세요.')).toBeTruthy();
  expect(previewTaskRepeat).not.toHaveBeenCalled();
  expect(setTaskRepeat).not.toHaveBeenCalled();
});

test('TSK005_BTN_Preview lists the next dates from the server and drops them after any change', async () => {
  jest.mocked(getTask).mockResolvedValue(task());
  jest.mocked(previewTaskRepeat).mockResolvedValueOnce(['2027-03-03', '2027-03-10', '2027-03-17'])
    .mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValueOnce([]);
  await open({}, true);
  await fireEvent.press(await screen.findByRole('checkbox', { name: '수' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '월' }));
  await fireEvent.press(screen.getByRole('button', { name: '예정일 보기' }));
  expect(await screen.findByRole('header', { name: '다음 예정일 3회' })).toBeTruthy();
  for (const day of ['2027-03-03', '2027-03-10', '2027-03-17']) expect(screen.getByText(formatDue(day, '20:00:00'))).toBeTruthy();
  expect(screen.getByText(`이 회차(${formatDue(start, null)})는 그대로 두고 다음 날짜부터 규칙을 따라요.`)).toBeTruthy();
  expect(previewTaskRepeat).toHaveBeenCalledWith({ householdId: 'home', start, draft: draft({ weekdays: [3] }) });

  await fireEvent.changeText(screen.getByLabelText('반복 간격 (주마다, 1~365)'), '2');
  expect(screen.queryByRole('header', { name: '다음 예정일 3회' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '예정일 보기' }));
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '예정일 보기' }));
  expect(await screen.findByText('조건에 맞는 날짜가 없어요.')).toBeTruthy();
  expect(setTaskRepeat).not.toHaveBeenCalled();
});

test('TSK005_Preview says an overdue occurrence does not bring back past dates', async () => {
  const past = addDays(householdToday(), -2);
  jest.mocked(getTask).mockResolvedValue(task({ due_date: past, due_time: null, overdue: true }));
  jest.mocked(previewTaskRepeat).mockResolvedValue([past, addDays(past, 1), addDays(past, 2), addDays(past, 3), addDays(past, 4)]);
  await open({}, true);
  await fireEvent.press(await screen.findByRole('radio', { name: '매일' }));
  await fireEvent.press(screen.getByRole('button', { name: '예정일 보기' }));
  expect(await screen.findByText('오늘보다 지난 날짜는 새로 만들지 않고 오늘부터 만들어요.')).toBeTruthy();
  expect(screen.queryByText(/그대로 두고 다음 날짜부터/)).toBeNull();
});

test('TSK005_BTN_Save sends the rule with the stored version and retries with the same request', async () => {
  const onSaved = jest.fn();
  jest.mocked(getTask).mockResolvedValue(task());
  jest.mocked(setTaskRepeat).mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValueOnce({
    household_id: 'home', occurrence_id: 'occ', task_id: 'task-occ', rule_id: 'rule-1', version: 4, generated: 13, removed: 0,
  });
  await open({ onSaved }, true);
  await fireEvent.press(await screen.findByRole('checkbox', { name: '목' }));
  await fireEvent.changeText(screen.getByLabelText('미리 알림 (며칠 전, 0~30)'), '2');
  await save();
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  expect(onSaved).not.toHaveBeenCalled();
  await save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  const sent = { householdId: 'home', occurrenceId: 'occ', expectedVersion: 3, draft: draft({ weekdays: [1, 4], notifyBefore: '2' }) };
  expect(jest.mocked(setTaskRepeat).mock.calls).toEqual([[sent, 'request-1'], [sent, 'request-1']]);
});

test('TSK-005 edits an active rule from this occurrence, stops it, and reloads after a change made elsewhere', async () => {
  let current = task({ repeating: true, repeat: rule() });
  jest.mocked(getTask).mockImplementation(async () => current);
  jest.mocked(setTaskRepeat).mockImplementationOnce(async () => {
    current = { ...current, version: 4, title: '분리수거 (재활용)' };
    throw { code: 'PT409', message: 'TASK_CHANGED' };
  });
  const onSaved = jest.fn();
  await open({ onSaved });
  expect(await screen.findByRole('radio', { name: '반복 사용', checked: true })).toBeTruthy();
  expect(screen.getByLabelText('반복 간격 (주마다, 1~365)').props.value).toBe('2');
  expect(screen.getByRole('checkbox', { name: '목', checked: true })).toBeTruthy();
  expect(screen.getByLabelText('종료일 (예: 2027-12-31)').props.value).toBe('2027-12-31');
  expect(screen.getByLabelText('미리 알림 (며칠 전, 0~30)').props.value).toBe('1');
  expect(screen.getByText('규칙: 2주마다 월·목 · 2027년 12월 31일까지')).toBeTruthy();
  expect(screen.getByText(/^이 회차부터 바뀌어요\./)).toBeTruthy();

  await fireEvent.press(screen.getByRole('radio', { name: '반복 안 함' }));
  expect(screen.getByText('반복을 끄면 이 회차 다음부터 만들지 않아요. 지난 회차와 완료 기록은 그대로 남아요.')).toBeTruthy();
  await save();
  expect(await screen.findByText('다른 가족이 먼저 이 할 일을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(await screen.findByText('할 일: 분리수거 (재활용)')).toBeTruthy();
  // The form restarts from the latest copy: the rule is still on.
  expect(screen.getByRole('radio', { name: '반복 사용', checked: true })).toBeTruthy();
  expect(setTaskRepeat).toHaveBeenCalledWith({ householdId: 'home', occurrenceId: 'occ', expectedVersion: 3, draft: expect.objectContaining({ enabled: false }) }, 'request-1');

  jest.mocked(setTaskRepeat).mockResolvedValueOnce({
    household_id: 'home', occurrence_id: 'occ', task_id: 'task-occ', rule_id: null, version: 5, generated: 0, removed: 4,
  });
  await fireEvent.press(screen.getByRole('radio', { name: '반복 안 함' }));
  await save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(setTaskRepeat).toHaveBeenLastCalledWith(expect.objectContaining({ expectedVersion: 4, draft: expect.objectContaining({ enabled: false }) }), 'request-2');
});

test('TSK-005 a stopped rule starts off again from its occurrence slot', async () => {
  jest.mocked(getTask).mockResolvedValue(task({ due_date: '2027-03-02', repeat: rule({ active: false, frequency: 'MONTHLY', day_of_month: 15, weekdays: null }) }));
  await open();
  expect(await screen.findByRole('radio', { name: '반복 안 함', checked: true })).toBeTruthy();
  // The slot (2027-03-01), not the moved due date, is where a new rule would start.
  expect(screen.getByText(`시작: ${formatDue(start, '20:00:00')} (이 회차)`)).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '반복 사용' }));
  expect(screen.getByRole('checkbox', { name: '월', checked: true })).toBeTruthy();
  expect(screen.queryByText(/^이 회차부터 바뀌어요\./)).toBeNull();
});

test('TSK-005 without a due date asks for one first, and a missing task leaves the screen', async () => {
  const onCancel = jest.fn();
  const onClose = jest.fn();
  jest.mocked(getTask).mockResolvedValueOnce(task({ due_date: null, due_time: null }));
  const first = await open({ onCancel });
  expect(await screen.findByText('반복하려면 기한 날짜가 있어야 해요. 할 일 수정에서 기한을 먼저 정해 주세요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '돌아가기' }));
  expect(onCancel).toHaveBeenCalled();
  await first.unmount();

  jest.mocked(getTask).mockRejectedValue({ code: 'PT404', message: 'NOT_FOUND' });
  await open({ onClose });
  await fireEvent.press(await screen.findByRole('button', { name: '할 일 목록으로' }));
  expect(onClose).toHaveBeenCalled();
});

test('TSK005_BTN_Cancel leaves without saving', async () => {
  const onCancel = jest.fn();
  jest.mocked(getTask).mockResolvedValue(task());
  await open({ onCancel }, true);
  await fireEvent.press(await screen.findByRole('radio', { name: '매일' }));
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(onCancel).toHaveBeenCalled();
  expect(setTaskRepeat).not.toHaveBeenCalled();
});
