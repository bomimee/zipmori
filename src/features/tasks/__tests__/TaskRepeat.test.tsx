import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listHouseholdMembers, type HouseholdMember } from '@/features/household/household';
import { useMemberNames } from '@/features/household/MemberNames';
import { addDays, addMonths, dayInWords, householdToday, monthStart } from '@/shared/dates';
import { TaskRepeat } from '../TaskRepeat';
import { previewTaskRepeat, setTaskRepeat, type RepeatDraft, type TaskRepeat as Rule } from '../repeat';
import { createTaskRequestId, formatDue, getTask, type Task } from '../tasks';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../tasks', () => ({ ...jest.requireActual('../tasks'), getTask: jest.fn(), createTaskRequestId: jest.fn() }));
jest.mock('../repeat', () => ({ ...jest.requireActual('../repeat'), setTaskRepeat: jest.fn(), previewTaskRepeat: jest.fn() }));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholdMembers: jest.fn() }));
jest.mock('@/features/household/MemberNames', () => ({ ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: jest.fn() }));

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
const open = async (handlers: { onSaved?: () => void; onCancel?: () => void; onClose?: () => void } = {}, turnOn = false) => {
  const view = await show(<TaskRepeat householdId="home" occurrenceId="occ" onSaved={handlers.onSaved ?? jest.fn()}
    onCancel={handlers.onCancel ?? jest.fn()} onClose={handlers.onClose ?? jest.fn()} />);
  if (turnOn) await fireEvent.press(await screen.findByRole('radio', { name: '반복 사용' }));
  return view;
};
const draft = (extra: Partial<RepeatDraft> = {}): RepeatDraft => ({
  enabled: true, frequency: 'WEEKLY', interval: '1', weekdays: [1], dayOfMonth: '1', endType: 'NEVER', endDate: '', notifyBefore: '0',
  assign: 'FIXED', rotation: [], ...extra,
});
const save = () => fireEvent.press(screen.getByRole('button', { name: '저장' }));
// The family in joining order; the choices show me first.
const member = (user_id: string, joined_at: string): HouseholdMember => ({ household_id: 'home', user_id, role: 'MEMBER', joined_at });
const family = [member('other-account-id', '2026-01-01T00:00:00Z'), member('me-account', '2026-02-01T00:00:00Z'), member('kid-account-id', '2026-03-01T00:00:00Z')];
const turns = () => within(screen.getByLabelText('돌아가며 맡을 가족 (2명 이상, 누른 순서대로)'));
const turnBoxes = () => turns().getAllByRole('checkbox').map((box) => [box.props.accessibilityLabel, box.props.accessibilityState.checked]);
const pick = (name: string) => fireEvent.press(turns().getByRole('checkbox', { name }));
const saved = { household_id: 'home', occurrence_id: 'occ', task_id: 'task-occ', rule_id: 'rule-1', version: 4, generated: 13, removed: 0 };
const goneHint = '가족 공간에서 나간 사람이 순서에 있어요. 눌러서 빼 주세요.';

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createTaskRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(listHouseholdMembers).mockResolvedValue(family);
  jest.mocked(useMemberNames).mockReturnValue(new Map([['other-account-id', '아빠'], ['kid-account-id', '하준']]));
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
  expect(screen.getByLabelText('몇 주마다 (1이면 매주)').props.value).toBe('1');
  expect(screen.getByRole('radio', { name: '종료 없음', checked: true })).toBeTruthy();
  expect(screen.queryByLabelText('종료일 (예: 2027-12-31)')).toBeNull();
  expect(screen.getByText('매 회차 담당: 나 외 1명 · 20:00')).toBeTruthy();
  expect(screen.getByText('이 회차의 담당·시각·세부 단계가 앞으로 만들 회차에 그대로 들어가요. 나중에 바꾸면 반복을 다시 저장해 주세요.')).toBeTruthy();
  expect(screen.getByText('규칙: 매주 월')).toBeTruthy();

  await fireEvent.press(screen.getByRole('radio', { name: '매월' }));
  expect(screen.queryByRole('checkbox', { name: '월' })).toBeNull();
  expect(screen.getByLabelText('반복할 날짜 (1~31일)').props.value).toBe('1');
  expect(screen.getByLabelText('몇 달마다 (1이면 매월)')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('반복할 날짜 (1~31일)'), '31');
  expect(screen.getByText('그날이 없는 달은 말일에 만들고, 다음 달은 다시 31일에 만들어요.')).toBeTruthy();
  expect(screen.getByText('규칙: 매월 31일 (없는 날은 그달 말일)')).toBeTruthy();

  await fireEvent.press(screen.getByRole('radio', { name: '매일' }));
  expect(screen.queryByLabelText('반복할 날짜 (1~31일)')).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('며칠마다 (1이면 매일)'), '3');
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
  await fireEvent.changeText(screen.getByLabelText('몇 주마다 (1이면 매주)'), '0');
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

  await fireEvent.changeText(screen.getByLabelText('몇 주마다 (1이면 매주)'), '2');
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
  expect(screen.getByLabelText('몇 주마다 (1이면 매주)').props.value).toBe('2');
  expect(screen.getByRole('checkbox', { name: '목', checked: true })).toBeTruthy();
  expect(screen.getByLabelText('종료일 (예: 2027-12-31)').props.value).toBe('2027-12-31');
  expect(screen.getByLabelText('미리 알림 (며칠 전, 0~30)').props.value).toBe('1');
  expect(screen.getByText('0은 기한 당일이에요. 시각이 없으면 오전 9시에 알려요.')).toBeTruthy();
  expect(screen.getByText('규칙: 2주마다 월·목 · 2027년 12월 31일까지')).toBeTruthy();
  expect(screen.getByText(/^이 회차부터 바뀌어요\./)).toBeTruthy();

  await fireEvent.press(screen.getByRole('radio', { name: '반복 안 함' }));
  expect(screen.getByText('반복을 끄면 이 회차 다음부터 만들지 않아요. 지난 회차와 완료 기록은 그대로 남아요.')).toBeTruthy();
  await save();
  expect(await screen.findByText('다른 가족이 먼저 이 집안일을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(await screen.findByText('집안일: 분리수거 (재활용)')).toBeTruthy();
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
  expect(await screen.findByText('반복하려면 기한 날짜가 있어야 해요. 집안일 수정에서 기한을 먼저 정해 주세요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '돌아가기' }));
  expect(onCancel).toHaveBeenCalled();
  await first.unmount();

  jest.mocked(getTask).mockRejectedValue({ code: 'PT404', message: 'NOT_FOUND' });
  await open({ onClose });
  await fireEvent.press(await screen.findByRole('button', { name: '집안일 목록으로' }));
  expect(onClose).toHaveBeenCalled();
});

test('S23-H TSK005_AssignmentMode offers turns, starts them with whoever has this occurrence and follows the order pressed', async () => {
  const onSaved = jest.fn();
  jest.mocked(getTask).mockResolvedValue(task({ assignees: ['me-account'] }));
  jest.mocked(setTaskRepeat).mockResolvedValue(saved);
  await open({ onSaved }, true);
  expect(await screen.findByRole('radio', { name: '매번 같은 담당자', checked: true })).toBeTruthy();
  expect(screen.getByRole('radio', { name: '돌아가며 한 명씩', checked: false })).toBeTruthy();
  expect(within(screen.getByLabelText('담당 방식')).getAllByRole('radio')).toHaveLength(2);
  expect(screen.getByText('매 회차 담당: 나 · 20:00')).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: '아빠' })).toBeNull();
  expect(listHouseholdMembers).toHaveBeenCalledWith('home');

  await fireEvent.press(screen.getByRole('radio', { name: '돌아가며 한 명씩' }));
  expect(screen.getByRole('radio', { name: '돌아가며 한 명씩', checked: true })).toBeTruthy();
  // The family, me first; whoever has this occurrence is in already.
  expect(turnBoxes()).toEqual([['나', true], ['아빠', false], ['하준', false]]);
  expect(screen.getByText('2명 이상 고르면 누른 순서대로 한 명씩 돌아가며 맡아요.')).toBeTruthy();
  expect(screen.getByText('순서를 바꾸려면 뺐다가 다시 골라 주세요. 이 회차의 시각·세부 단계는 앞으로 만들 회차에 그대로 들어가요.')).toBeTruthy();
  expect(screen.queryByText(/^매 회차 담당: /)).toBeNull();
  expect(screen.queryByText(/^이 회차의 담당·시각·세부 단계가/)).toBeNull();
  expect(screen.queryByText(/^규칙: /)).toBeNull();
  await save();
  expect(screen.getByText('돌아가며 맡을 가족을 2명 이상 골라 주세요.')).toBeTruthy();
  expect(setTaskRepeat).not.toHaveBeenCalled();

  await pick('하준');
  await pick('아빠');
  expect(turnBoxes()).toEqual([['나', true], ['아빠', true], ['하준', true]]);
  expect(screen.queryByText(goneHint)).toBeNull();
  // I have this occurrence, so the one pressed after me is next.
  expect(screen.getByText('이 회차 담당은 그대로예요(나). 다음 회차부터 하준 → 아빠 → 나 순서로 한 명씩 맡아요.')).toBeTruthy();
  expect(screen.queryByText('2명 이상 고르면 누른 순서대로 한 명씩 돌아가며 맡아요.')).toBeNull();
  expect(screen.getByText('규칙: 매주 월')).toBeTruthy();
  // Taken off and chosen again, someone goes to the end of the order.
  await pick('하준');
  expect(screen.getByText('이 회차 담당은 그대로예요(나). 다음 회차부터 아빠 → 나 순서로 한 명씩 맡아요.')).toBeTruthy();
  await pick('하준');
  expect(screen.getByText('이 회차 담당은 그대로예요(나). 다음 회차부터 아빠 → 하준 → 나 순서로 한 명씩 맡아요.')).toBeTruthy();
  await save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(jest.mocked(setTaskRepeat).mock.calls).toEqual([[{
    householdId: 'home', occurrenceId: 'occ', expectedVersion: 3,
    draft: draft({ assign: 'ROTATE', rotation: ['me-account', 'other-account-id', 'kid-account-id'] }),
  }, 'request-1']]);
});

test('S23-H the turns start with the first chosen when several of the order have this occurrence, or nobody has', async () => {
  // The occurrence lists 아빠 before me, and still has someone who has left the family since.
  jest.mocked(getTask).mockResolvedValueOnce(task({ assignees: ['gone-account-id', 'other-account-id', 'me-account'] }))
    .mockResolvedValue(task({ assignees: [] }));
  const first = await open({}, true);
  await fireEvent.press(await screen.findByRole('radio', { name: '돌아가며 한 명씩' }));
  // Those of them who are in the family are in, in the order the choices are shown.
  expect(turnBoxes()).toEqual([['나', true], ['아빠', true], ['하준', false]]);
  expect(screen.getByText('이 회차 담당은 그대로예요(나 외 2명). 다음 회차부터 나 → 아빠 순서로 한 명씩 맡아요.')).toBeTruthy();
  await pick('하준');
  expect(screen.getByText('이 회차 담당은 그대로예요(나 외 2명). 다음 회차부터 나 → 아빠 → 하준 순서로 한 명씩 맡아요.')).toBeTruthy();
  // Only 아빠 of the order has it now, so 하준 is next.
  await pick('나');
  expect(screen.getByText('이 회차 담당은 그대로예요(나 외 2명). 다음 회차부터 하준 → 아빠 순서로 한 명씩 맡아요.')).toBeTruthy();
  await pick('아빠');
  expect(screen.getByText('2명 이상 고르면 누른 순서대로 한 명씩 돌아가며 맡아요.')).toBeTruthy();
  expect(screen.queryByText(/^이 회차 담당은 그대로예요/)).toBeNull();

  // Back to the same people and to turns again: the order chosen is still there.
  await fireEvent.press(screen.getByRole('radio', { name: '매번 같은 담당자' }));
  expect(screen.queryByLabelText('돌아가며 맡을 가족 (2명 이상, 누른 순서대로)')).toBeNull();
  expect(screen.getByText('매 회차 담당: 나 외 2명 · 20:00')).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '돌아가며 한 명씩' }));
  expect(turnBoxes()).toEqual([['나', false], ['아빠', false], ['하준', true]]);
  await first.unmount();

  await open({}, true);
  await fireEvent.press(await screen.findByRole('radio', { name: '돌아가며 한 명씩' }));
  expect(turnBoxes()).toEqual([['나', false], ['아빠', false], ['하준', false]]);
  await pick('하준');
  await pick('나');
  expect(screen.getByText('이 회차 담당은 그대로예요(담당자 없음). 다음 회차부터 하준 → 나 순서로 한 명씩 맡아요.')).toBeTruthy();
});

test('S23-H a rule that takes turns opens with its order and keeps it when something else changes', async () => {
  const onSaved = jest.fn();
  jest.mocked(getTask).mockResolvedValue(task({ assignees: ['kid-account-id'], due_time: null, repeating: true, repeat: rule({ rotation: ['kid-account-id', 'other-account-id'] }) }));
  jest.mocked(setTaskRepeat).mockResolvedValue(saved);
  await open({ onSaved });
  expect(await screen.findByRole('radio', { name: '돌아가며 한 명씩', checked: true })).toBeTruthy();
  expect(await screen.findByRole('checkbox', { name: '하준', checked: true })).toBeTruthy();
  expect(turnBoxes()).toEqual([['나', false], ['아빠', true], ['하준', true]]);
  // 하준 has this occurrence, so 아빠 is next.
  expect(screen.getByText('이 회차 담당은 그대로예요(하준). 다음 회차부터 아빠 → 하준 순서로 한 명씩 맡아요.')).toBeTruthy();
  // The same people every time shows who they are, without a time when the task has none.
  await fireEvent.press(screen.getByRole('radio', { name: '매번 같은 담당자' }));
  expect(screen.getByText('매 회차 담당: 하준')).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '돌아가며 한 명씩' }));
  expect(turnBoxes()).toEqual([['나', false], ['아빠', true], ['하준', true]]);
  await fireEvent.changeText(screen.getByLabelText('미리 알림 (며칠 전, 0~30)'), '3');
  await save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(jest.mocked(setTaskRepeat).mock.calls).toEqual([[{
    householdId: 'home', occurrenceId: 'occ', expectedVersion: 3,
    draft: {
      enabled: true, frequency: 'WEEKLY', interval: '2', weekdays: [1, 4], dayOfMonth: '1', endType: 'ON_DATE', endDate: '2027-12-31', notifyBefore: '3',
      assign: 'ROTATE', rotation: ['kid-account-id', 'other-account-id'],
    },
  }, 'request-1']]);
});

test('S23-H a household of one is not asked about turns, but a rule that takes them keeps the choice', async () => {
  jest.mocked(listHouseholdMembers).mockResolvedValue([family[1]]);
  jest.mocked(getTask).mockResolvedValueOnce(task({ assignees: ['me-account'] }))
    .mockResolvedValue(task({ assignees: ['me-account'], repeating: true, repeat: rule({ rotation: ['me-account'] }) }));
  const first = await open({}, true);
  expect(await screen.findByText('매 회차 담당: 나 · 20:00')).toBeTruthy();
  await waitFor(() => expect(listHouseholdMembers).toHaveBeenCalledTimes(1));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(screen.queryByRole('radio', { name: '돌아가며 한 명씩' })).toBeNull();
  expect(screen.queryByRole('radio', { name: '매번 같은 담당자' })).toBeNull();
  await first.unmount();

  // The others of its order have left: it says so by asking for two, and can be set to the same person every time.
  await open();
  expect(await screen.findByRole('checkbox', { name: '나', checked: true })).toBeTruthy();
  expect(screen.getByRole('radio', { name: '돌아가며 한 명씩', checked: true })).toBeTruthy();
  expect(turnBoxes()).toEqual([['나', true]]);
  await save();
  expect(screen.getByText('돌아가며 맡을 가족을 2명 이상 골라 주세요.')).toBeTruthy();
  expect(setTaskRepeat).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('radio', { name: '매번 같은 담당자' }));
  expect(screen.getByText('매 회차 담당: 나 · 20:00')).toBeTruthy();
  // The choice does not go away with the turns: they can be chosen again.
  expect(screen.getByRole('radio', { name: '돌아가며 한 명씩', checked: false })).toBeTruthy();
  jest.mocked(setTaskRepeat).mockResolvedValue(saved);
  await save();
  await waitFor(() => expect(setTaskRepeat).toHaveBeenCalledWith(
    expect.objectContaining({ draft: expect.objectContaining({ assign: 'FIXED', rotation: ['me-account'] }) }), 'request-1'));
});

test('S23-H someone of the order who has left shows as gone and can be taken off; the server refusing them reads the family again', async () => {
  const onSaved = jest.fn();
  // 하준 leaves between the two reads of the family.
  jest.mocked(listHouseholdMembers).mockResolvedValueOnce(family).mockResolvedValue([family[0], family[1]]);
  jest.mocked(getTask).mockResolvedValue(task({ repeating: true, repeat: rule({ rotation: ['me-account', 'kid-account-id'] }) }));
  jest.mocked(setTaskRepeat).mockRejectedValueOnce({ code: '22023', message: 'ASSIGNEE_NOT_MEMBER' }).mockResolvedValueOnce(saved);
  await open({ onSaved });
  expect(await screen.findByRole('checkbox', { name: '하준', checked: true })).toBeTruthy();
  expect(screen.queryByText(goneHint)).toBeNull();
  await save();
  expect(await screen.findByText('선택한 담당자 중 지금 가족 구성원이 아닌 사람이 있어요. 담당자를 다시 골라 주세요.')).toBeTruthy();
  expect(await screen.findByRole('checkbox', { name: '하준 (가족 공간에서 나감)', checked: true })).toBeTruthy();
  expect(listHouseholdMembers).toHaveBeenCalledTimes(2);
  expect(turnBoxes()).toEqual([['나', true], ['아빠', false], ['하준 (가족 공간에서 나감)', true]]);
  // Under the list it says what to do about them, in place of turns that cannot be saved.
  expect(screen.getByText(goneHint)).toBeTruthy();
  expect(screen.queryByText(/^이 회차 담당은 그대로예요/)).toBeNull();
  expect(screen.queryByText('2명 이상 고르면 누른 순서대로 한 명씩 돌아가며 맡아요.')).toBeNull();
  expect(onSaved).not.toHaveBeenCalled();
  // Taken off, they are no longer offered.
  await pick('하준 (가족 공간에서 나감)');
  expect(turnBoxes()).toEqual([['나', true], ['아빠', false]]);
  expect(screen.queryByText(goneHint)).toBeNull();
  expect(screen.getByText('2명 이상 고르면 누른 순서대로 한 명씩 돌아가며 맡아요.')).toBeTruthy();
  await pick('아빠');
  await save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(setTaskRepeat).toHaveBeenLastCalledWith(
    expect.objectContaining({ draft: expect.objectContaining({ assign: 'ROTATE', rotation: ['me-account', 'other-account-id'] }) }), 'request-2');
  // Only the refusal that is about the family reads it again.
  expect(listHouseholdMembers).toHaveBeenCalledTimes(2);
});

test('S23-H while the family is not read, turns are not offered; a rule that takes them shows its order by name and waits', async () => {
  jest.mocked(listHouseholdMembers).mockRejectedValueOnce(new Error('Network request failed')).mockResolvedValue(family);
  jest.mocked(getTask).mockResolvedValue(task());
  const first = await open({}, true);
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  // Said as a failure, for a screen reader too.
  expect(screen.getByRole('alert').props.children).toBe('네트워크를 확인하고 다시 시도해 주세요.');
  expect(screen.queryByRole('radio', { name: '돌아가며 한 명씩' })).toBeNull();
  expect(screen.getByText('매 회차 담당: 나 외 1명 · 20:00')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '가족 목록 다시 불러오기' }));
  expect(await screen.findByRole('radio', { name: '돌아가며 한 명씩' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '가족 목록 다시 불러오기' })).toBeNull();
  expect(screen.queryByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeNull();
  await first.unmount();

  let arrive: (members: HouseholdMember[]) => void = () => undefined;
  jest.mocked(listHouseholdMembers).mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
  jest.mocked(getTask).mockResolvedValue(task({ repeating: true, repeat: rule({ rotation: ['kid-account-id', 'other-account-id'] }) }));
  await open();
  expect(await screen.findByRole('radio', { name: '돌아가며 한 명씩', checked: true })).toBeTruthy();
  expect(screen.getByText('가족 목록을 불러오고 있어요.')).toBeTruthy();
  expect(screen.queryByLabelText('돌아가며 맡을 가족 (2명 이상, 누른 순서대로)')).toBeNull();
  expect(screen.queryByRole('checkbox', { name: /하준/ })).toBeNull();
  expect(screen.queryByText(goneHint)).toBeNull();
  // 아빠 is the one of the order who has this occurrence.
  expect(screen.getByText('이 회차 담당은 그대로예요(나 외 1명). 다음 회차부터 하준 → 아빠 순서로 한 명씩 맡아요.')).toBeTruthy();
  await act(async () => arrive(family));
  expect(await screen.findByRole('checkbox', { name: '하준', checked: true })).toBeTruthy();
  expect(screen.queryByText('가족 목록을 불러오고 있어요.')).toBeNull();
  expect(turnBoxes()).toEqual([['나', false], ['아빠', true], ['하준', true]]);
});

test('S23-H one person is not an order to preview; the dates are dropped when the order changes; a server without turns says so', async () => {
  jest.mocked(getTask).mockResolvedValue(task({ assignees: ['me-account'] }));
  jest.mocked(previewTaskRepeat).mockResolvedValue(['2027-03-08', '2027-03-15']);
  let fail: (error: unknown) => void = () => undefined;
  jest.mocked(setTaskRepeat).mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
  await open({}, true);
  await fireEvent.press(await screen.findByRole('radio', { name: '돌아가며 한 명씩' }));
  await fireEvent.press(screen.getByRole('button', { name: '예정일 보기' }));
  expect(screen.getByText('돌아가며 맡을 가족을 2명 이상 골라 주세요.')).toBeTruthy();
  expect(previewTaskRepeat).not.toHaveBeenCalled();
  await pick('아빠');
  await fireEvent.press(screen.getByRole('button', { name: '예정일 보기' }));
  expect(await screen.findByRole('header', { name: '다음 예정일 2회' })).toBeTruthy();
  expect(screen.queryByText('돌아가며 맡을 가족을 2명 이상 골라 주세요.')).toBeNull();
  await pick('하준');
  expect(screen.queryByRole('header', { name: '다음 예정일 2회' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '예정일 보기' }));
  expect(await screen.findByRole('header', { name: '다음 예정일 2회' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '매번 같은 담당자' }));
  expect(screen.queryByRole('header', { name: '다음 예정일 2회' })).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: '돌아가며 한 명씩' }));

  await save();
  // While it is being saved, nothing of the order can be changed.
  for (const name of ['나', '아빠', '하준']) expect(turns().getByRole('checkbox', { name })).toBeDisabled();
  expect(screen.getByRole('radio', { name: '매번 같은 담당자' })).toBeDisabled();
  expect(screen.getByRole('radio', { name: '돌아가며 한 명씩' })).toBeDisabled();
  await act(async () => fail({ code: 'PGRST202', message: 'Could not find the function public.set_task_repeat in the schema cache' }));
  expect(await screen.findByText('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.')).toBeTruthy();
  expect(turnBoxes()).toEqual([['나', true], ['아빠', true], ['하준', true]]);
  for (const name of ['나', '아빠', '하준']) expect(turns().getByRole('checkbox', { name })).not.toBeDisabled();
  expect(screen.getByRole('radio', { name: '매번 같은 담당자' })).not.toBeDisabled();
  expect(listHouseholdMembers).toHaveBeenCalledTimes(1);
});

test('S23-H the same people every time keeps no order that was not chosen', async () => {
  jest.mocked(getTask).mockResolvedValue(task({ assignees: ['me-account'] }));
  jest.mocked(setTaskRepeat).mockResolvedValue(saved);
  await open({}, true);
  await fireEvent.press(await screen.findByRole('radio', { name: '돌아가며 한 명씩' }));
  await pick('나');
  expect(turnBoxes()).toEqual([['나', false], ['아빠', false], ['하준', false]]);
  await fireEvent.press(screen.getByRole('radio', { name: '매번 같은 담당자' }));
  await save();
  await waitFor(() => expect(setTaskRepeat).toHaveBeenCalledTimes(1));
  expect(jest.mocked(setTaskRepeat).mock.calls[0]).toEqual([{ householdId: 'home', occurrenceId: 'occ', expectedVersion: 3, draft: draft() }, 'request-1']);
});

test('S23-H a family of two can take turns; when one of them leaves while turns are chosen, the choice stays', async () => {
  // 하준 leaves between the two reads of the family.
  jest.mocked(listHouseholdMembers).mockResolvedValueOnce([family[1], family[2]]).mockResolvedValue([family[1]]);
  jest.mocked(getTask).mockResolvedValue(task({ assignees: ['me-account'] }));
  jest.mocked(setTaskRepeat).mockRejectedValueOnce({ code: '22023', message: 'ASSIGNEE_NOT_MEMBER' });
  await open({}, true);
  await fireEvent.press(await screen.findByRole('radio', { name: '돌아가며 한 명씩' }));
  expect(turnBoxes()).toEqual([['나', true], ['하준', false]]);
  await pick('하준');
  expect(screen.getByText('이 회차 담당은 그대로예요(나). 다음 회차부터 하준 → 나 순서로 한 명씩 맡아요.')).toBeTruthy();
  await save();
  expect(await screen.findByRole('checkbox', { name: '하준 (가족 공간에서 나감)', checked: true })).toBeTruthy();
  expect(turnBoxes()).toEqual([['나', true], ['하준 (가족 공간에서 나감)', true]]);
  expect(screen.getByText(goneHint)).toBeTruthy();
  expect(screen.queryByText(/^이 회차 담당은 그대로예요/)).toBeNull();
  // Alone in the family now, with turns still chosen: there is a way back to the same person every time.
  expect(screen.getByRole('radio', { name: '돌아가며 한 명씩', checked: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '매번 같은 담당자' }));
  expect(screen.getByText('매 회차 담당: 나 · 20:00')).toBeTruthy();
  // And then, as for any household of one, turns are not asked about.
  expect(screen.queryByLabelText('담당 방식')).toBeNull();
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
