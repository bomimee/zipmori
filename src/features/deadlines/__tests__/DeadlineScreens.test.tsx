import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listHouseholdMembers, type HouseholdMember } from '@/features/household/household';
import { getStickerBook, parseStickerBook } from '@/features/stickers/stickers';
import { TaskForm } from '@/features/tasks/TaskForm';
import { NewTask } from '@/features/tasks/TaskFormScreens';
import { createDeadlineTask, createTaskRequestId } from '@/features/tasks/tasks';
import { addDays, addMonths, formatDay, householdMoment, householdToday } from '@/shared/dates';
import { DeadlineDetail } from '../DeadlineDetail';
import { DeadlineForm } from '../DeadlineForm';
import { EditDeadline } from '../DeadlineFormScreens';
import { DeadlineList } from '../DeadlineList';
import {
  createDeadline, createDeadlineRequestId, deleteDeadline, getDeadline, listDeadlineRenewals, listDeadlineTasks, listDeadlines,
  renewDeadline, updateDeadline, type Deadline, type DeadlineSummary,
} from '../deadlines';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../deadlines', () => ({
  ...jest.requireActual('../deadlines'),
  listDeadlines: jest.fn(), getDeadline: jest.fn(), listDeadlineRenewals: jest.fn(), listDeadlineTasks: jest.fn(), createDeadline: jest.fn(),
  updateDeadline: jest.fn(), renewDeadline: jest.fn(), deleteDeadline: jest.fn(), createDeadlineRequestId: jest.fn(),
}));
jest.mock('@/features/tasks/tasks', () => ({
  ...jest.requireActual('@/features/tasks/tasks'), createDeadlineTask: jest.fn(), createTask: jest.fn(), createTaskRequestId: jest.fn(),
}));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholdMembers: jest.fn() }));
jest.mock('@/features/stickers/stickers', () => ({ ...jest.requireActual('@/features/stickers/stickers'), getStickerBook: jest.fn() }));

const today = householdToday();
const other = 'other-account-id';
const member = (user_id: string, role: HouseholdMember['role'], joined_at: string): HouseholdMember => ({ household_id: 'home', user_id, role, joined_at });
const members = [member(other, 'ADMIN', '2026-01-01T00:00:00Z'), member('me-account', 'MEMBER', '2026-02-01T00:00:00Z')];
const row = (id: string, title: string, extra: Partial<DeadlineSummary> = {}): DeadlineSummary => ({
  deadline_id: id, category: 'INSURANCE', title, expires_on: addDays(today, 40), status: 'NORMAL', days_left: 40, target_member_id: null,
  assignee_id: null, visibility: 'HOUSEHOLD', owner_id: 'me-account', can_edit: true, reminder_to: 'me-account', round: 1, version: 1,
  updated_at: '2026-12-11T00:00:00Z', sort_key: addDays(today, 40), total_count: 3, due_count: 2, ...extra,
});
const stored = (extra: Partial<Deadline> = {}): Deadline => ({
  deadline_id: 'health', category: 'INSURANCE', title: '건강 보험', expires_on: addDays(today, 10), status: 'DUE_SOON', days_left: 10,
  target_member_id: other, assignee_id: other, repeat_value: 1, repeat_unit: 'YEAR', reminders: [0, 7, 30], description: '보험사 콜센터',
  visibility: 'SELECTED', members: [other], owner_id: 'me-account', can_edit: true, can_share: true, reminder_to: other,
  allowed_assignees: [other, 'me-account'], round: 2, version: 4, created_at: '2026-12-11T00:00:00Z', updated_at: '2026-12-11T00:00:00Z', ...extra,
});
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);
const save = () => fireEvent.press(screen.getByRole('button', { name: '저장' }));
const group = (label: string) => within(screen.getByLabelText(label));
const assignees = '갱신 담당자 (볼 수 있는 사람 중에서)';

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createDeadlineRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(createTaskRequestId).mockImplementation(() => `task-request-${++request}`);
  jest.mocked(listHouseholdMembers).mockResolvedValue(members);
  jest.mocked(listDeadlineRenewals).mockResolvedValue([]);
  jest.mocked(listDeadlineTasks).mockResolvedValue([]);
});
afterEach(() => { jest.restoreAllMocks(); });

test('EXP-001 shows the due count and what the caller reads, filters by category, status and person, sorts, searches and resets', async () => {
  const onOpen = jest.fn();
  const onAdd = jest.fn();
  const passport = row('passport', '여권', { category: 'DOCUMENT', expires_on: addDays(today, -3), status: 'EXPIRED', days_left: -3,
    target_member_id: other, visibility: 'PRIVATE' });
  const car = row('car', '자동차 보험', { expires_on: today, status: 'DUE_SOON', days_left: 0 });
  const lease = row('lease', '전세 계약', { category: 'CONTRACT', visibility: 'SELECTED', reminder_to: null });
  jest.mocked(listDeadlines).mockImplementation(async ({ filters }) => {
    if (filters.category === 'ALL' && filters.status === 'DUE_SOON') return { rows: [], next: null };
    if (filters.category === 'DOCUMENT' && filters.status === 'NORMAL') return { rows: [], next: null };
    if (filters.category === 'INSURANCE') return { rows: [{ ...car, total_count: 1 }], next: null };
    if (filters.target === other || filters.query) return { rows: [{ ...passport, total_count: 1 }], next: null };
    if (filters.sort === 'NAME') return { rows: [car, lease, passport], next: null };
    return { rows: [passport, car, lease], next: null };
  });
  await show(<DeadlineList householdId="home" onOpen={onOpen} onAdd={onAdd} />);

  expect(await screen.findByText('만료 임박·만료됨 2개')).toBeTruthy();
  // S23-F: the whole list holds the family birthdays too.
  expect(screen.getByText('만료일·생일 3개')).toBeTruthy();
  const passportRow = screen.getByRole('button', {
    name: `여권, 문서 · 만료 ${formatDay(addDays(today, -3), today)} · D+3 · 만료됨 · 대상 구성원 other-ac · 나만 보기`,
  });
  expect(screen.getByRole('button', { name: '자동차 보험, 보험 · 만료 오늘 · D-day · 만료 임박' })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^전세 계약, 계약 · .* · 선택한 가족만 · 알림 받을 사람 없음$/ })).toBeTruthy();
  await fireEvent.press(passportRow);
  expect(onOpen).toHaveBeenCalledWith(passport);
  await fireEvent.press(screen.getByRole('button', { name: '만료 추가' }));
  expect(onAdd).toHaveBeenCalled();

  await fireEvent.press(group('카테고리').getByRole('radio', { name: '보험' }));
  expect(await screen.findByText('보험 · 만료일 1개')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '검색·필터 초기화' }));
  await fireEvent.press(await screen.findByRole('radio', { name: '구성원 other-ac' }));
  expect(await screen.findByText('대상 구성원 other-ac · 만료일·생일 1개')).toBeTruthy();
  expect(listDeadlines).toHaveBeenLastCalledWith(expect.objectContaining({ filters: expect.objectContaining({ target: other }) }));
  await fireEvent.press(group('대상 가족').getByRole('radio', { name: '전체' }));
  expect(listDeadlines).toHaveBeenLastCalledWith(expect.objectContaining({ filters: expect.objectContaining({ target: null }) }));
  expect(screen.queryByRole('button', { name: '검색·필터 초기화' })).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: '이름순' }));
  await waitFor(() => expect(listDeadlines).toHaveBeenLastCalledWith(expect.objectContaining({ filters: expect.objectContaining({ sort: 'NAME' }) })));
  await fireEvent.changeText(screen.getByLabelText('만료일 검색 (이름·메모)'), ' 여권 ');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByText("'여권' 검색 · 만료일·생일 1개")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '검색·필터 초기화' }));
  expect(listDeadlines).toHaveBeenLastCalledWith(expect.objectContaining({ filters: expect.objectContaining({ query: '', sort: 'NAME' }) }));
  expect(screen.getByLabelText('만료일 검색 (이름·메모)').props.value).toBe('');

  await fireEvent.press(group('카테고리').getByRole('radio', { name: '문서' }));
  await fireEvent.press(screen.getByRole('radio', { name: '여유 있음' }));
  expect(await screen.findByText('조건에 맞는 만료일이 없어요.')).toBeTruthy();
  expect(screen.queryByText(/만료 임박·만료됨/)).toBeNull();
  expect(screen.queryByText('한 달 안에 만료될 게 없어요.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '검색·필터 초기화' }));
  await fireEvent.press(group('상태').getByRole('radio', { name: '만료 임박' }));
  expect(await screen.findByText('30일 안에 만료되는 항목이 없어요.')).toBeTruthy();
  expect(screen.queryByText('한 달 안에 만료될 게 없어요.')).toBeNull();
});

test('EXP-002 create: required fields, a past date kept as expired, P-05 visibility with chosen members, readers only as assignees', async () => {
  const onSaved = jest.fn();
  jest.mocked(createDeadline)
    .mockRejectedValueOnce({ code: '22023', message: 'ASSIGNEE_NOT_ALLOWED' })
    .mockResolvedValue({ household_id: 'home', deadline_id: 'd-1', version: 1, round: 1, status: 'EXPIRED', reminders_scheduled: 0 });
  await show(<DeadlineForm householdId="home" onSaved={onSaved} onCancel={jest.fn()} />);
  expect(await group(assignees).findByRole('radio', { name: '나', checked: true })).toBeTruthy();
  expect(screen.getByRole('radio', { name: '가족 전체', checked: true })).toBeTruthy();
  expect(screen.getByText('가족 모두가 보고 수정할 수 있어요.')).toBeTruthy();
  expect(screen.getByRole('radio', { name: '반복 안 함', checked: true })).toBeTruthy();
  for (const name of ['30일 전', '7일 전', '당일']) expect(screen.getByRole('checkbox', { name, checked: true })).toBeTruthy();
  expect(screen.getByText('고른 날 오전 9시에 알려요.')).toBeTruthy();
  expect(screen.getByText('알림 받는 사람: 나')).toBeTruthy();

  await save();
  expect(screen.getByText('카테고리를 골라 주세요.')).toBeTruthy();
  expect(screen.getByText('기한 이름은 1~100자로 입력해 주세요.')).toBeTruthy();
  expect(screen.getByText('만료일을 2027-03-01 형식으로 입력해 주세요.')).toBeTruthy();
  expect(createDeadline).not.toHaveBeenCalled();

  const past = addDays(today, -3);
  await fireEvent.press(screen.getByRole('radio', { name: '보험' }));
  await fireEvent.changeText(screen.getByLabelText('기한 이름 (예: 자동차 보험)'), '자동차 보험');
  // S23-A: a date months or years away is one press.
  await fireEvent.press(screen.getByRole('button', { name: '만료일: 1년 뒤' }));
  expect(screen.getByLabelText('만료일 (예: 2027-03-01)').props.value).toBe(addMonths(today, 12));
  await fireEvent.changeText(screen.getByLabelText('만료일 (예: 2027-03-01)'), past);
  expect(screen.getByText(`${formatDay(past, today)}은 지난 날짜예요. 만료됨으로 저장되고, 이미 지난 알림은 보내지 않아요.`)).toBeTruthy();
  expect(screen.queryByText('카테고리를 골라 주세요.')).toBeNull();
  await fireEvent.press(group(assignees).getByRole('radio', { name: '구성원 other-ac' }));
  expect(screen.getByText('알림 받는 사람: 구성원 other-ac')).toBeTruthy();

  // D-10: making it private takes the other member off at once.
  await fireEvent.press(screen.getByRole('radio', { name: '나만 보기' }));
  expect(screen.getByText('구성원 other-ac은(는) 새 공개 범위에서 볼 수 없어 담당 지정을 풀었어요.')).toBeTruthy();
  expect(screen.getByText('등록한 사람만 보고 수정할 수 있어요. 관리자도 볼 수 없어요.')).toBeTruthy();
  expect(group(assignees).queryByRole('radio', { name: '구성원 other-ac' })).toBeNull();
  expect(group(assignees).getByRole('radio', { name: '지정 안 함', checked: true })).toBeTruthy();
  expect(screen.getByText('알림 받는 사람: 나 (등록한 사람)')).toBeTruthy();
  expect(screen.getByText('알림에는 항목 이름을 보이지 않고 일반 안내 문구로 보내요.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('radio', { name: '선택한 가족만' }));
  await save();
  expect(screen.getByText('함께 볼 가족을 한 명 이상 골라 주세요.')).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: '나' })).toBeNull();
  await fireEvent.press(screen.getByRole('checkbox', { name: '구성원 other-ac' }));
  expect(screen.queryByText('함께 볼 가족을 한 명 이상 골라 주세요.')).toBeNull();
  await fireEvent.press(screen.getByRole('radio', { name: '가족 전체' }));
  await fireEvent.press(screen.getByRole('radio', { name: '선택한 가족만' }));
  expect(screen.getByRole('checkbox', { name: '구성원 other-ac', checked: false })).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: '구성원 other-ac' }));
  await fireEvent.press(group(assignees).getByRole('radio', { name: '구성원 other-ac' }));
  await save();
  const values = {
    householdId: 'home', category: 'INSURANCE', title: '자동차 보험', expiresOn: past, target: null, assignee: other, repeatEnabled: false,
    repeatValue: '1', repeatUnit: 'YEAR', reminders: [0, 7, 30], description: '', visibility: 'SELECTED', members: [other],
  };
  expect(createDeadline).toHaveBeenLastCalledWith(values, 'request-1');
  expect(await screen.findByText('담당자는 이 만료일을 볼 수 있는 사람 중에서 골라 주세요.')).toBeTruthy();
  expect(group(assignees).getByRole('radio', { name: '지정 안 함', checked: true })).toBeTruthy();
  await waitFor(() => expect(listHouseholdMembers).toHaveBeenCalledTimes(2));

  await fireEvent.press(screen.getByRole('radio', { name: '반복' }));
  await fireEvent.changeText(screen.getByLabelText('반복 주기 (1~999)'), '0');
  await save();
  expect(screen.getByText('반복 주기는 1~999 사이의 숫자로 입력해 주세요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('반복 주기 (1~999)'), '6');
  await fireEvent.press(screen.getByRole('radio', { name: '개월' }));
  expect(screen.getByText('갱신할 때 이 주기로 다음 만료일을 제안해요.')).toBeTruthy();
  await save();
  expect(createDeadline).toHaveBeenLastCalledWith({ ...values, assignee: null, repeatEnabled: true, repeatValue: '6', repeatUnit: 'MONTH' }, 'request-2');
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('d-1'));
});

test('EXP-002 edit by a member who is not the owner: content only, a stale copy is reloaded, and EXP002_BTN_Delete confirms first', async () => {
  const onSaved = jest.fn();
  const onReload = jest.fn();
  const onDeleted = jest.fn();
  const shared = stored({ title: '자동차 보험', visibility: 'HOUSEHOLD', members: [], owner_id: other, can_share: false, assignee_id: other });
  jest.mocked(updateDeadline).mockRejectedValueOnce({ code: 'PT409', message: 'DEADLINE_CHANGED' });
  jest.mocked(deleteDeadline).mockResolvedValue({ household_id: 'home', deadline_id: 'health', version: 5, deleted: true, reminders_cancelled: 2 });
  await show(<DeadlineForm householdId="home" deadline={shared} onSaved={onSaved} onCancel={jest.fn()} onReload={onReload} onDeleted={onDeleted} />);
  expect(await screen.findByText('공개 범위: 가족 전체 (등록한 사람만 바꿀 수 있어요)')).toBeTruthy();
  expect(screen.queryByRole('radio', { name: '나만 보기' })).toBeNull();
  expect(screen.getByRole('radio', { name: '반복', checked: true })).toBeTruthy();
  expect(screen.getByLabelText('반복 주기 (1~999)').props.value).toBe('1');
  expect(group(assignees).getByRole('radio', { name: '구성원 other-ac', checked: true })).toBeTruthy();

  await fireEvent.changeText(screen.getByLabelText('기한 이름 (예: 자동차 보험)'), '자동차 보험 (다이렉트)');
  await save();
  expect(updateDeadline).toHaveBeenCalledWith(expect.objectContaining({
    deadlineId: 'health', expectedVersion: 4, title: '자동차 보험 (다이렉트)', visibility: 'HOUSEHOLD', members: [], repeatEnabled: true,
  }), 'request-1');
  expect(await screen.findByText('다른 가족이 먼저 이 만료일을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: '최신 내용 다시 불러오기' }));
  expect(onReload).toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', { name: '만료일 삭제' }));
  expect(screen.getByText("'자동차 보험'을(를) 삭제할까요? 목록과 알림에서 사라지고, 갱신 이력과 준비 할 일은 지금 볼 수 있는 사람에게만 남아요.")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  expect(deleteDeadline).toHaveBeenCalledWith({ householdId: 'home', deadlineId: 'health', expectedVersion: 4 }, 'request-2');
  await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  expect(onSaved).not.toHaveBeenCalled();
});

test('EXP-002 edit by the owner warns that narrowing takes readers off prep tasks; leaving with changes asks first', async () => {
  const onCancel = jest.fn();
  await show(<DeadlineForm householdId="home" deadline={stored()} onSaved={jest.fn()} onCancel={onCancel} />);
  expect(await screen.findByRole('checkbox', { name: '구성원 other-ac', checked: true })).toBeTruthy();
  expect(screen.queryByText(/준비 할 일 담당에서도 빠져요/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('checkbox', { name: '구성원 other-ac' }));
  expect(screen.getByText('볼 수 없게 되는 가족은 이 만료일의 준비 할 일 담당에서도 빠져요. 끝낸 할 일 기록은 남아요.')).toBeTruthy();
  expect(screen.getByText('구성원 other-ac은(는) 새 공개 범위에서 볼 수 없어 담당 지정을 풀었어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(screen.getByRole('header', { name: '작성 중인 내용을 버릴까요?' })).toBeTruthy();
  expect(onCancel).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: '계속 작성' }));
  expect(screen.queryByRole('header', { name: '작성 중인 내용을 버릴까요?' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  await fireEvent.press(screen.getByRole('button', { name: '버리고 나가기' }));
  expect(onCancel).toHaveBeenCalledTimes(2);
});

test('EXP-002 EDIT opened by a reader who cannot edit (a direct link) shows why and goes back', async () => {
  const onCancel = jest.fn();
  jest.mocked(getDeadline).mockResolvedValue(stored({ owner_id: other, members: ['me-account'], can_edit: false, can_share: false }));
  await show(<EditDeadline householdId="home" deadlineId="health" onSaved={jest.fn()} onCancel={onCancel} onDeleted={jest.fn()} />);
  expect(await screen.findByText('이 만료일은 등록한 사람만 수정할 수 있어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
  expect(screen.queryByRole('button', { name: '만료일 삭제' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '돌아가기' }));
  expect(onCancel).toHaveBeenCalled();
});

test('EXP-003 shows the deadline, renews with an offered date only when applied, lists history and prep tasks, and deletes', async () => {
  const onEdit = jest.fn();
  const onAddTask = jest.fn();
  const onOpenTask = jest.fn();
  const onClose = jest.fn();
  const deadline = stored();
  const suggestion = addMonths(deadline.expires_on, 12);
  jest.mocked(getDeadline).mockResolvedValue(deadline);
  jest.mocked(listDeadlineRenewals).mockResolvedValue([{ renewal_id: 'r1', round: 1, previous_expires_on: addDays(today, -355),
    expires_on: deadline.expires_on, renewed_by: 'me-account', created_at: '2026-12-11T00:30:00Z' }]);
  const prep = { occurrence_id: 'o1', task_id: 't1', title: '서류 준비', status: 'READY' as const, due_date: addDays(today, 5), due_time: null,
    assignees: [other], completed_at: null };
  jest.mocked(listDeadlineTasks).mockResolvedValue([prep]);
  jest.mocked(renewDeadline)
    .mockRejectedValueOnce({ code: 'PT409', message: 'ALREADY_RENEWED' })
    .mockResolvedValue({ household_id: 'home', deadline_id: 'health', version: 5, renewal_id: 'r2', round: 3, expires_on: suggestion,
      status: 'NORMAL', reminders_scheduled: 3 });
  jest.mocked(deleteDeadline).mockResolvedValue({ household_id: 'home', deadline_id: 'health', version: 5, deleted: true, reminders_cancelled: 3 });
  await show(<DeadlineDetail householdId="home" deadlineId="health" onEdit={onEdit} onAddTask={onAddTask} onOpenTask={onOpenTask} onClose={onClose} />);

  expect(await screen.findByRole('header', { name: '건강 보험' })).toBeTruthy();
  for (const fact of [
    `보험 · 만료 ${formatDay(deadline.expires_on, today)} · D-10 · 만료 임박`, '대상: 구성원 other-ac', '갱신 담당: 구성원 other-ac',
    '알림 받는 사람: 구성원 other-ac', '알림: 30일 전, 7일 전, 당일 오전 9시', '반복: 1년마다',
    '공개 범위: 선택한 가족만 (나, 구성원 other-ac)', '등록한 사람: 나', '보험사 콜센터',
  ]) expect(screen.getByText(fact)).toBeTruthy();
  expect(await screen.findByText(`1회차: ${formatDay(addDays(today, -355), today)} → ${formatDay(deadline.expires_on, today)} · 나 · 기록 ${householdMoment('2026-12-11T00:30:00Z')}`)).toBeTruthy();
  await fireEvent.press(await screen.findByRole('button', { name: /^서류 준비, 예정 · / }));
  expect(onOpenTask).toHaveBeenCalledWith(prep);
  await fireEvent.press(screen.getByRole('button', { name: '준비 할 일 만들기' }));
  expect(onAddTask).toHaveBeenCalledWith(deadline);
  // S22-G-A: the same words as the task form; finishing a task still does not renew.
  expect(screen.getByText('준비할 일은 이 만료일을 볼 수 있는 가족만 보고 맡을 수 있어요. 할 일을 완료해도 갱신은 따로 기록해요.')).toBeTruthy();

  // D-09: the new date is entered; the usual period is only offered.
  // S22-G-B: the date now, and the field's own label asks for the new one.
  expect(screen.getByText(`지금 만료일은 ${formatDay(deadline.expires_on, today)}이에요.`)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '갱신 완료' }));
  expect(screen.getByText('새 만료일을 2027-03-01 형식으로 입력해 주세요.')).toBeTruthy();
  // S23-A: the quick choices count from the expiry shown, not from today.
  await fireEvent.press(screen.getByRole('button', { name: '새 만료일: 2년 뒤' }));
  expect(screen.getByLabelText('새 만료일 (예: 2028-03-01)').props.value).toBe(addMonths(deadline.expires_on, 24));
  await fireEvent.changeText(screen.getByLabelText('새 만료일 (예: 2028-03-01)'), deadline.expires_on);
  await fireEvent.press(screen.getByRole('button', { name: '갱신 완료' }));
  expect(screen.getByText('새 만료일은 지금 만료일보다 뒤 날짜로 입력해 주세요.')).toBeTruthy();
  expect(renewDeadline).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: `1년마다 기준 ${suggestion}로 채우기` }));
  expect(screen.getByLabelText('새 만료일 (예: 2028-03-01)').props.value).toBe(suggestion);
  await fireEvent.press(screen.getByRole('button', { name: '갱신 완료' }));
  expect(renewDeadline).toHaveBeenLastCalledWith({ householdId: 'home', deadlineId: 'health', expectedRound: 2, expiresOn: suggestion }, 'request-1');
  expect(await screen.findByText('다른 가족이 이미 이번 갱신을 완료했어요. 최신 만료일을 확인해 주세요.')).toBeTruthy();
  await waitFor(() => expect(getDeadline).toHaveBeenCalledTimes(2));
  await fireEvent.changeText(await screen.findByLabelText('새 만료일 (예: 2028-03-01)'), suggestion);
  // S21-C: the family hearts follow once the book is read (synthetic values).
  jest.mocked(getStickerBook).mockResolvedValue(parseStickerBook({ hearts: 14, today: 8, daily_limit: 10, stickers: [] }));
  await fireEvent.press(screen.getByRole('button', { name: '갱신 완료' }));
  expect(await screen.findByText(`갱신했어요. 새 만료일은 ${formatDay(suggestion, today)}이고, 알림도 새 날짜로 다시 잡았어요. 가족 하트 +2 (오늘 8/10).`)).toBeTruthy();
  expect(getStickerBook).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(getDeadline).toHaveBeenCalledTimes(3));

  await fireEvent.press(await screen.findByRole('button', { name: '수정' }));
  expect(onEdit).toHaveBeenCalledWith(deadline);
  await fireEvent.press(screen.getByRole('button', { name: '만료일 삭제' }));
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  expect(deleteDeadline).toHaveBeenCalledWith({ householdId: 'home', deadlineId: 'health', expectedVersion: 4 }, expect.any(String));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
});

test('S22-J a round renewed elsewhere clears the date typed for the old round; a refused delete asks again from the start', async () => {
  const onClose = jest.fn();
  jest.mocked(getDeadline).mockResolvedValueOnce(stored())
    .mockResolvedValueOnce(stored({ round: 3, version: 5, expires_on: addDays(today, 375) }))
    .mockResolvedValue(stored({ round: 3, version: 6, expires_on: addDays(today, 375) }));
  jest.mocked(renewDeadline).mockRejectedValue({ code: 'PT409', message: 'ALREADY_RENEWED' });
  jest.mocked(deleteDeadline).mockRejectedValue({ code: 'PT409', message: 'DEADLINE_CHANGED' });
  await show(<DeadlineDetail householdId="home" deadlineId="health" onEdit={jest.fn()} onAddTask={jest.fn()} onOpenTask={jest.fn()} onClose={onClose} />);

  await fireEvent.changeText(await screen.findByLabelText('새 만료일 (예: 2028-03-01)'), addDays(today, 370));
  await fireEvent.press(screen.getByRole('button', { name: '갱신 완료' }));
  expect(await screen.findByText('다른 가족이 이미 이번 갱신을 완료했어요. 최신 만료일을 확인해 주세요.')).toBeTruthy();
  await waitFor(() => expect(getDeadline).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByLabelText('새 만료일 (예: 2028-03-01)').props.value).toBe(''));

  await fireEvent.press(screen.getByRole('button', { name: '만료일 삭제' }));
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  expect(await screen.findByText('다른 가족이 먼저 이 만료일을 바꿨어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  await waitFor(() => expect(getDeadline).toHaveBeenCalledTimes(3));
  expect(await screen.findByRole('button', { name: '만료일 삭제' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '삭제 확정' })).toBeNull();
  expect(jest.mocked(deleteDeadline).mock.calls.map(([input]) => input.expectedVersion)).toEqual([5]);
  expect(onClose).not.toHaveBeenCalled();
});

test('EXP-003 for a selected reader: read only, still preparing tasks; nobody to remind is said; a hidden deadline leaves', async () => {
  const onClose = jest.fn();
  jest.mocked(getDeadline).mockResolvedValueOnce(stored({ owner_id: other, members: ['me-account'], can_edit: false, can_share: false,
    assignee_id: null, reminder_to: null }));
  await show(<DeadlineDetail householdId="home" deadlineId="health" onEdit={jest.fn()} onAddTask={jest.fn()} onOpenTask={jest.fn()} onClose={onClose} />);
  expect(await screen.findByText('이 만료일은 등록한 사람만 갱신하고 수정할 수 있어요. 준비 할 일은 함께 만들고 진행할 수 있어요.')).toBeTruthy();
  expect(screen.getByText('담당자도 등록한 사람도 이 만료일을 볼 수 있는 가족 공간에 없어 알림을 보낼 사람이 없어요.')).toBeTruthy();
  expect(screen.getByText('알림 받는 사람: 없음 · 담당자를 정해 주세요')).toBeTruthy();
  expect(screen.getByText('공개 범위: 선택한 가족만 (구성원 other-ac, 나)')).toBeTruthy();
  for (const name of ['갱신 완료', '수정', '만료일 삭제']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.getByRole('button', { name: '준비 할 일 만들기' })).toBeTruthy();
  expect(await screen.findByText('아직 준비할 일이 없어요.')).toBeTruthy();
  // S22-G-B: a picture beside it, hidden from screen readers.
  expect(screen.getByText('📋', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByText('📋')).toBeNull();
  expect(screen.getByText('아직 갱신 기록이 없어요.')).toBeTruthy();

  jest.mocked(getDeadline).mockRejectedValue({ code: 'PT404', message: 'NOT_FOUND' });
  await screen.unmount();
  await show(<DeadlineDetail householdId="home" deadlineId="secret" onEdit={jest.fn()} onAddTask={jest.fn()} onOpenTask={jest.fn()} onClose={onClose} />);
  expect(await screen.findByText('만료일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '만료일 목록으로' }));
  expect(onClose).toHaveBeenCalled();
});

test('TSK-002 with DeadlineId: only readers can be assigned, no item or repeat, and the task is made linked', async () => {
  const onSaved = jest.fn();
  jest.mocked(createDeadlineTask)
    .mockRejectedValueOnce({ code: 'PT404', message: 'NOT_FOUND' })
    .mockResolvedValue({ household_id: 'home', task_id: 't1', occurrence_id: 'o1', version: 1, deadline_id: 'lease' });
  await show(<TaskForm householdId="home" deadline={{ id: 'lease', title: '전세 계약', allowedAssignees: ['me-account'] }} onSaved={onSaved} onCancel={jest.fn()} />);
  expect(await screen.findByRole('checkbox', { name: '나', checked: true })).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: '구성원 other-ac' })).toBeNull();
  expect(screen.getByText('준비할 만료일: 전세 계약. 이 만료일을 볼 수 있는 가족만 보고 맡을 수 있어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '관련 물건 선택 (선택)' })).toBeNull();
  expect(screen.queryByRole('radio', { name: '저장 후 반복 설정' })).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('할 일 이름'), '집주인 연락');
  await save();
  expect(createDeadlineTask).toHaveBeenLastCalledWith(expect.objectContaining({
    householdId: 'home', deadlineId: 'lease', title: '집주인 연락', assignees: ['me-account'], item: null,
  }), expect.any(String));
  expect(await screen.findByText('연결할 만료일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.')).toBeTruthy();
  await save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('o1'));
});

test('TSK-002 with DeadlineId: when who can read it narrows meanwhile, the deadline is read again and the typed form stays', async () => {
  const onSaved = jest.fn();
  const lease = stored({ deadline_id: 'lease', title: '전세 계약', allowed_assignees: ['me-account', other] });
  jest.mocked(getDeadline).mockResolvedValueOnce(lease).mockResolvedValue({ ...lease, allowed_assignees: ['me-account'] });
  jest.mocked(createDeadlineTask)
    .mockRejectedValueOnce({ code: '22023', message: 'ASSIGNEE_NOT_ALLOWED' })
    .mockResolvedValue({ household_id: 'home', task_id: 't1', occurrence_id: 'o1', version: 1, deadline_id: 'lease' });
  await show(<NewTask householdId="home" deadlineId="lease" onSaved={onSaved} onCancel={jest.fn()} />);
  await fireEvent.press(await screen.findByRole('checkbox', { name: '구성원 other-ac' }));
  await fireEvent.changeText(screen.getByLabelText('할 일 이름'), '집주인 연락');
  await save();
  expect(createDeadlineTask).toHaveBeenLastCalledWith(expect.objectContaining({ assignees: ['me-account', other], deadlineId: 'lease' }), expect.any(String));
  expect(await screen.findByText('만료일 준비 할 일은 그 만료일을 볼 수 있는 가족만 담당할 수 있어요. 담당자를 다시 골라 주세요.')).toBeTruthy();
  await waitFor(() => expect(getDeadline).toHaveBeenCalledTimes(2));
  const revoked = await screen.findByRole('checkbox', { name: '구성원 other-ac (이 만료일을 볼 수 없음)', checked: true });
  expect(screen.getByLabelText('할 일 이름').props.value).toBe('집주인 연락');
  await save();
  expect(screen.getByText('이 만료일을 볼 수 있는 가족만 담당할 수 있어요. 볼 수 없는 담당자를 빼 주세요.')).toBeTruthy();
  expect(createDeadlineTask).toHaveBeenCalledTimes(1);
  await fireEvent.press(revoked);
  expect(screen.queryByRole('checkbox', { name: '구성원 other-ac (이 만료일을 볼 수 없음)' })).toBeNull();
  await save();
  expect(createDeadlineTask).toHaveBeenLastCalledWith(expect.objectContaining({ assignees: ['me-account'], deadlineId: 'lease' }), expect.any(String));
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('o1'));
});
