import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { listHouseholdMembers, type HouseholdMember } from '@/features/household/household';
import { useMemberNames } from '@/features/household/MemberNames';
import { getStickerBook, parseStickerBook } from '@/features/stickers/stickers';
import { TaskForm } from '@/features/tasks/TaskForm';
import { NewTask } from '@/features/tasks/TaskFormScreens';
import { createDeadlineTask, createTaskRequestId } from '@/features/tasks/tasks';
import { addDays, addMonths, dayInWords, dDay, daysBetween, formatDay, householdMoment, householdToday } from '@/shared/dates';
import { BirthdayForm } from '../BirthdayForm';
import { DeadlineDetail } from '../DeadlineDetail';
import { EditDeadline, NewDeadline } from '../DeadlineFormScreens';
import { DeadlineList } from '../DeadlineList';
import {
  createDeadline, createDeadlineRequestId, deleteDeadline, getDeadline, listDeadlineRenewals, listDeadlineTasks, listDeadlines,
  renewDeadline, updateDeadline, type Deadline, type DeadlineSummary,
} from '../deadlines';

// S23-F. Real Reusables components; only the Supabase API boundary (and the nicknames read through it) is replaced.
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
jest.mock('@/features/household/MemberNames', () => ({ ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: jest.fn() }));
jest.mock('@/features/stickers/stickers', () => ({ ...jest.requireActual('@/features/stickers/stickers'), getStickerBook: jest.fn() }));

// Synthetic people: the one using the app, a parent, a child, and someone who joined later and has no nickname.
const today = householdToday();
const mom = 'mom-account-id';
const kid = 'kid-account-id';
const aunt = 'aunt-account-id';
const member = (user_id: string, role: HouseholdMember['role'], joined_at: string): HouseholdMember => ({ household_id: 'home', user_id, role, joined_at });
const family = [member(mom, 'ADMIN', '2026-01-01T00:00:00Z'), member('me-account', 'MEMBER', '2026-02-01T00:00:00Z'), member(kid, 'MEMBER', '2026-03-01T00:00:00Z')];
const names = new Map([[mom, '엄마'], [kid, '하준']]);
const soon = addDays(today, 10);
const stored = (extra: Partial<Deadline> = {}): Deadline => ({
  deadline_id: 'mom-day', category: 'BIRTHDAY', title: '엄마 생일', expires_on: soon, status: 'DUE_SOON', days_left: 10, target_member_id: mom,
  assignee_id: null, repeat_value: 1, repeat_unit: 'YEAR', reminders: [0, 7], description: '등산화', visibility: 'SELECTED', members: [kid],
  owner_id: 'me-account', can_edit: true, can_share: true, reminder_to: null, allowed_assignees: ['me-account', kid], round: 1, version: 3,
  created_at: '2026-12-11T00:00:00Z', updated_at: '2026-12-11T00:00:00Z', ...extra,
});
const row = (extra: Partial<DeadlineSummary> = {}): DeadlineSummary => ({
  deadline_id: 'mom-day', category: 'BIRTHDAY', title: '엄마 생일', expires_on: soon, status: 'DUE_SOON', days_left: 10, target_member_id: mom,
  assignee_id: null, visibility: 'SELECTED', owner_id: 'me-account', can_edit: true, reminder_to: null, round: 1, version: 3,
  updated_at: '2026-12-11T00:00:00Z', sort_key: soon, total_count: 2, due_count: 1, ...extra,
});
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);
const save = () => fireEvent.press(screen.getByRole('button', { name: '저장' }));
const group = (label: string) => within(screen.getByLabelText(label));
const findGroup = async (label: string) => within(await screen.findByLabelText(label));
const whose = '누구의 생일인가요?';
const nameField = '생일 이름 (예: 엄마 생일)';
const dayField = '생일 날짜 (예: 2027-05-03)';
// The two ways to add, in the order they are shown.
const addButtons = () => screen.getAllByRole('button', { name: /^(만료 추가|가족 생일 등록)$/ })
  .map((button) => (within(button).queryByText('만료 추가') ? '만료 추가' : '가족 생일 등록'));
// The state filter's choices as they are named.
const statusNames = () => group('상태').getAllByRole('radio').map((radio) => radio.props.accessibilityLabel);
// The idea chips (each has its own label); the plain button under them is checked by name.
const ideaChips = () => screen.queryAllByRole('button', { name: /, 준비할 일로 만들기$/ }).map((button) => button.props.accessibilityLabel);
const detail = (on: Partial<Parameters<typeof DeadlineDetail>[0]> = {}) => <DeadlineDetail householdId="home" deadlineId="mom-day" onEdit={jest.fn()}
  onAddTask={jest.fn()} onOpenTask={jest.fn()} onClose={jest.fn()} {...on} />;

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createDeadlineRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(createTaskRequestId).mockImplementation(() => `task-request-${++request}`);
  jest.mocked(listHouseholdMembers).mockResolvedValue(family);
  jest.mocked(useMemberNames).mockReturnValue(names);
  jest.mocked(listDeadlineRenewals).mockResolvedValue([]);
  jest.mocked(listDeadlineTasks).mockResolvedValue([]);
  jest.mocked(getStickerBook).mockRejectedValue(new Error('offline'));
});
afterEach(() => { jest.restoreAllMocks(); });

test('registering a member\'s birthday: whose it is decides who sees it, the name follows the person, a birth date becomes the coming day', async () => {
  const onSaved = jest.fn();
  jest.mocked(createDeadline)
    .mockRejectedValueOnce({ code: '22023', message: 'TARGET_NOT_MEMBER' })
    .mockResolvedValue({ household_id: 'home', deadline_id: 'b-1', version: 1, round: 1, status: 'NORMAL', reminders_scheduled: 2 });
  await show(<BirthdayForm householdId="home" onSaved={onSaved} onCancel={jest.fn()} />);

  // Everyone but the one registering, then someone outside the household. One's own birthday is not offered.
  expect((await (await findGroup(whose)).findAllByRole('radio')).map((choice) => choice.props.accessibilityLabel)).toEqual(['엄마', '하준', '가족 공간에 없는 사람']);
  expect(group(whose).queryByRole('radio', { checked: true })).toBeNull();
  expect(screen.getByText('내 생일은 여기서 등록하지 않아요. 다른 가족이 등록해야 준비하는 모습이 나에게 보이지 않아요.')).toBeTruthy();
  expect(screen.getByText('누구의 생일인지 고르면 누가 보게 되는지 알려 드려요.')).toBeTruthy();
  expect(screen.getByRole('radio', { name: '네, 같은 날', checked: true })).toBeTruthy();
  expect(screen.getByText('생일이 지나면 다음 해 같은 날로 자동으로 넘어가요.')).toBeTruthy();
  expect(screen.getAllByRole('checkbox').map((box) => [box.props.accessibilityLabel, box.props.accessibilityState.checked])).toEqual([
    ['30일 전', false], ['14일 전', false], ['7일 전', true], ['3일 전', false], ['1일 전', false], ['당일', true],
  ]);
  expect(screen.getByText('고른 날 오전 9시에, 이 생일을 보는 가족에게 알려요. 생일인 사람에게는 보내지 않아요.')).toBeTruthy();
  expect(screen.getByText('푸시 알림에는 생일 이름을 보이지 않고 일반 안내 문구로 보내요.')).toBeTruthy();

  await save();
  expect(screen.getByText('누구의 생일인지 골라 주세요.')).toBeTruthy();
  expect(screen.getByText('생일 이름은 1~100자로 입력해 주세요.')).toBeTruthy();
  expect(screen.getByText('생일 날짜를 2027-05-03 형식으로 입력해 주세요.')).toBeTruthy();
  expect(createDeadline).not.toHaveBeenCalled();

  // The name is offered from the nickname and follows the person until it is typed over.
  await fireEvent.press(group(whose).getByRole('radio', { name: '엄마' }));
  expect(screen.getByLabelText(nameField).props.value).toBe('엄마 생일');
  expect(screen.queryByText('누구의 생일인지 골라 주세요.')).toBeNull();
  // An active member is a plain choice: only someone who has left is listed apart.
  expect(group(whose).getAllByRole('radio').map((choice) => choice.props.accessibilityLabel)).toEqual(['엄마', '하준', '가족 공간에 없는 사람']);
  expect(screen.queryByText('생일 이름은 1~100자로 입력해 주세요.')).toBeNull();
  expect(screen.getByText('생일 날짜를 2027-05-03 형식으로 입력해 주세요.')).toBeTruthy();
  expect(screen.getByText('엄마님에게는 이 생일과 준비할 일이 보이지 않고, 알림도 가지 않아요.')).toBeTruthy();
  expect(screen.getByText('나, 하준에게만 보이고 미리 알려요.')).toBeTruthy();
  expect(screen.getByText('고치고 지우는 것은 등록한 사람만 할 수 있어요.')).toBeTruthy();
  await fireEvent.press(group(whose).getByRole('radio', { name: '하준' }));
  expect(screen.getByLabelText(nameField).props.value).toBe('하준 생일');
  expect(screen.getByText('나, 엄마에게만 보이고 미리 알려요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText(nameField), '우리 하준이 생일');
  await fireEvent.press(group(whose).getByRole('radio', { name: '엄마' }));
  expect(screen.getByLabelText(nameField).props.value).toBe('우리 하준이 생일');
  await fireEvent.changeText(screen.getByLabelText(nameField), '  ');
  await fireEvent.press(group(whose).getByRole('radio', { name: '가족 공간에 없는 사람' }));
  expect(screen.getByLabelText(nameField).props.value).toBe('');
  expect(screen.getByText('가족 모두가 보고, 가족 모두에게 미리 알려요.')).toBeTruthy();
  expect(screen.getByText('가족 누구나 고치고 지울 수 있어요.')).toBeTruthy();
  await fireEvent.press(group(whose).getByRole('radio', { name: '엄마' }));
  expect(screen.getByLabelText(nameField).props.value).toBe('엄마 생일');

  // A birth date works: the day saved is the coming one.
  const year = Number(today.slice(0, 4));
  const coming = `${year}-05-03` >= today ? `${year}-05-03` : `${year + 1}-05-03`;
  await fireEvent.changeText(screen.getByLabelText(dayField), '1990-05-03');
  expect(screen.getByText(`다가오는 생일: ${formatDay(coming, today)} · ${dDay(daysBetween(today, coming))} · 연도는 상관없어요. 해마다 같은 날짜로 알려요.`)).toBeTruthy();
  expect(screen.queryByText('생일 날짜를 2027-05-03 형식으로 입력해 주세요.')).toBeNull();
  await fireEvent.press(screen.getByRole('checkbox', { name: '7일 전' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '30일 전' }));
  await fireEvent.changeText(screen.getByLabelText('메모 (선택, 예: 갖고 싶어 한 것)'), '등산화');
  await save();
  const values = {
    householdId: 'home', category: 'BIRTHDAY', title: '엄마 생일', expiresOn: coming, target: mom, assignee: null, repeatEnabled: true,
    repeatValue: '1', repeatUnit: 'YEAR', reminders: [0, 30], description: '등산화', visibility: 'SELECTED', members: [kid],
  };
  expect(createDeadline).toHaveBeenLastCalledWith(values, 'request-1');
  // The family changed meanwhile: the members are read again before the next try.
  expect(await screen.findByText('가족 구성원이 바뀌었어요. 누구의 생일인지 다시 확인해 주세요.')).toBeTruthy();
  await waitFor(() => expect(listHouseholdMembers).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState.disabled).toBe(false));
  expect(onSaved).not.toHaveBeenCalled();
  // The same values go again under the same request.
  await save();
  expect(createDeadline).toHaveBeenLastCalledWith(values, 'request-1');
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('b-1'));
  expect(createDeadline).toHaveBeenCalledTimes(2);
});

test('a day that changes each year is saved as entered with no period and must not have passed; someone outside is the family\'s', async () => {
  const onSaved = jest.fn();
  const onCancel = jest.fn();
  const later = addDays(today, 60);
  const yesterday = addDays(today, -1);
  jest.mocked(useMemberNames).mockReturnValue(new Map());
  jest.mocked(createDeadline).mockResolvedValue({ household_id: 'home', deadline_id: 'b-2', version: 1, round: 1, status: 'NORMAL', reminders_scheduled: 0 });
  // CAL-001 on a chosen day starts from that day. There is nothing to delete yet, whatever the caller passes.
  await show(<BirthdayForm householdId="home" initialDay={later} onSaved={onSaved} onCancel={onCancel} onDeleted={jest.fn()} />);
  expect(screen.getByLabelText(dayField).props.value).toBe(later);
  expect(screen.queryByRole('header', { name: '생일 삭제' })).toBeNull();
  // Nothing was changed yet, so leaving does not ask.
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(onCancel).toHaveBeenCalledTimes(1);

  // Without a nickname there is no name to offer.
  await fireEvent.press(await (await findGroup(whose)).findByRole('radio', { name: '구성원 mom-acco' }));
  expect(screen.getByLabelText(nameField).props.value).toBe('');
  await fireEvent.press(group(whose).getByRole('radio', { name: '가족 공간에 없는 사람' }));
  await fireEvent.changeText(screen.getByLabelText(nameField), ' 외할머니 생신 ');
  // A yearly day is one of the coming twelve months, so its calendar ends there; a day that changes may be further off.
  const yearOn = dayInWords(addMonths(later, 12), today);
  await fireEvent.press(screen.getByRole('button', { name: '생일 날짜 달력 열기' }));
  await fireEvent.press(screen.getByRole('button', { name: '생일 날짜 달력: 다음 해' }));
  expect(screen.getByRole('button', { name: yearOn }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('radio', { name: '아니요 (음력 등)' }));
  expect(screen.getByRole('button', { name: yearOn }).props.accessibilityState.disabled).toBe(false);
  await fireEvent.press(screen.getByRole('button', { name: '생일 날짜 달력 닫기' }));
  expect(screen.getByText('생일이 지나면 다음 생일 날짜를 직접 정해 주세요.')).toBeTruthy();
  expect(screen.queryByText('생일이 지나면 다음 해 같은 날로 자동으로 넘어가요.')).toBeNull();
  expect(screen.getByText(`생일: ${formatDay(later, today)} · D-60`)).toBeTruthy();

  await fireEvent.changeText(screen.getByLabelText(dayField), yesterday);
  expect(screen.getByText('어제 · D+1 · 지난 날짜예요.')).toBeTruthy();
  await save();
  expect(screen.getByText('지난 날짜예요. 다가오는 생일 날짜를 입력해 주세요.')).toBeTruthy();
  expect(createDeadline).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText(dayField), later);
  expect(screen.queryByText('지난 날짜예요. 다가오는 생일 날짜를 입력해 주세요.')).toBeNull();
  await fireEvent.press(screen.getByRole('checkbox', { name: '7일 전' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: '당일' }));
  expect(screen.getByText('고르지 않으면 목록·달력에서만 보여요.')).toBeTruthy();

  // What was typed is not thrown away without asking. Typing on answers the question as well.
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(screen.getByRole('header', { name: '작성 중인 내용을 버릴까요?' })).toBeTruthy();
  expect(onCancel).toHaveBeenCalledTimes(1);
  await fireEvent.changeText(screen.getByLabelText('메모 (선택, 예: 갖고 싶어 한 것)'), '');
  expect(screen.queryByRole('header', { name: '작성 중인 내용을 버릴까요?' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(screen.getByRole('header', { name: '작성 중인 내용을 버릴까요?' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '계속 작성' }));
  expect(screen.queryByRole('header', { name: '작성 중인 내용을 버릴까요?' })).toBeNull();
  expect(onCancel).toHaveBeenCalledTimes(1);
  await save();
  expect(createDeadline).toHaveBeenLastCalledWith({
    householdId: 'home', category: 'BIRTHDAY', title: ' 외할머니 생신 ', expiresOn: later, target: null, assignee: null, repeatEnabled: false,
    repeatValue: '1', repeatUnit: 'YEAR', reminders: [], description: '', visibility: 'HOUSEHOLD', members: [],
  }, 'request-1');
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('b-2'));
});

test('saving a kept birthday again takes in who joined since; a changed copy is reloaded; deleting says what stays', async () => {
  const onSaved = jest.fn();
  const onReload = jest.fn();
  const onDeleted = jest.fn();
  // Registered while only two were here, so nobody else reads it yet.
  const birthday = stored({ visibility: 'PRIVATE', members: [], allowed_assignees: ['me-account'] });
  jest.mocked(updateDeadline)
    .mockRejectedValueOnce({ code: 'PT409', message: 'DEADLINE_CHANGED' })
    .mockResolvedValue({ household_id: 'home', deadline_id: 'mom-day', version: 4, rescheduled: false, tasks_unassigned: 0 });
  jest.mocked(deleteDeadline).mockResolvedValue({ household_id: 'home', deadline_id: 'mom-day', version: 4, deleted: true, reminders_cancelled: 2 });
  await show(<BirthdayForm householdId="home" deadline={birthday} onSaved={onSaved} onCancel={jest.fn()} onReload={onReload} onDeleted={onDeleted} />);

  expect(await (await findGroup(whose)).findByRole('radio', { name: '엄마', checked: true })).toBeTruthy();
  expect(screen.getByLabelText(nameField).props.value).toBe('엄마 생일');
  expect(screen.getByLabelText(dayField).props.value).toBe(soon);
  expect(screen.getByLabelText('메모 (선택, 예: 갖고 싶어 한 것)').props.value).toBe('등산화');
  expect(screen.queryByText(/내 생일은 여기서 등록하지 않아요/)).toBeNull();
  expect(screen.getByText('나, 하준에게만 보이고 미리 알려요.')).toBeTruthy();
  // Reloading is offered once the copy is known to be old, not before.
  expect(screen.queryByRole('button', { name: '최신 내용 다시 불러오기' })).toBeNull();

  await save();
  expect(updateDeadline).toHaveBeenLastCalledWith({
    householdId: 'home', category: 'BIRTHDAY', title: '엄마 생일', expiresOn: soon, target: mom, assignee: null, repeatEnabled: true, repeatValue: '1',
    repeatUnit: 'YEAR', reminders: [0, 7], description: '등산화', visibility: 'SELECTED', members: [kid], deadlineId: 'mom-day', expectedVersion: 3,
  }, 'request-1');
  expect(await screen.findByText('이 생일이 방금 바뀌었어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: '최신 내용 다시 불러오기' }));
  expect(onReload).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();

  expect(screen.getByRole('header', { name: '생일 삭제' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '생일 삭제' }));
  expect(screen.getByText("'엄마 생일'을(를) 삭제할까요? 목록과 알림에서 사라지고, 준비할 일은 지금 볼 수 있는 사람에게만 남아요.")).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  expect(deleteDeadline).toHaveBeenCalledWith({ householdId: 'home', deadlineId: 'mom-day', expectedVersion: 3 }, 'request-2');
  await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  await screen.unmount();

  // A delete refused because the birthday changed meanwhile stops the form too: nothing is saved over the newer copy.
  jest.mocked(deleteDeadline).mockRejectedValueOnce({ code: 'PT409', message: 'DEADLINE_CHANGED' });
  await show(<BirthdayForm householdId="home" deadline={birthday} onSaved={onSaved} onCancel={jest.fn()} onReload={onReload} onDeleted={onDeleted} />);
  await findGroup(whose);
  expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState.disabled).toBe(false);
  await fireEvent.press(screen.getByRole('button', { name: '생일 삭제' }));
  await fireEvent.press(screen.getByRole('button', { name: '삭제 확정' }));
  expect(await screen.findByText('이 생일이 방금 바뀌었어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState.disabled).toBe(true);
  expect(screen.getByRole('button', { name: '최신 내용 다시 불러오기' })).toBeTruthy();
  expect(onDeleted).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();
});

test('a person who has left stays a choice until saving makes it the family\'s; another editor cannot change whose it is', async () => {
  jest.mocked(updateDeadline).mockResolvedValue({ household_id: 'home', deadline_id: 'mom-day', version: 4, rescheduled: false, tasks_unassigned: 0 });
  const onSaved = jest.fn();
  // The person is no longer a member: what was kept from them has nobody to be kept from.
  jest.mocked(listHouseholdMembers).mockResolvedValue([family[1], family[2]]);
  jest.mocked(useMemberNames).mockReturnValue(new Map([[kid, '하준']]));
  await show(<BirthdayForm householdId="home" deadline={stored()} onSaved={onSaved} onCancel={jest.fn()} />);
  expect(await (await findGroup(whose)).findByRole('radio', { name: '구성원 mom-acco (가족 공간에서 나감)', checked: true })).toBeTruthy();
  expect(group(whose).getAllByRole('radio').map((choice) => choice.props.accessibilityLabel))
    .toEqual(['하준', '가족 공간에 없는 사람', '구성원 mom-acco (가족 공간에서 나감)']);
  expect(screen.getByText('구성원 mom-acco님은 가족 공간에서 나갔어요. 저장하면 가족 모두가 보는 생일이 돼요.')).toBeTruthy();
  await save();
  expect(updateDeadline).toHaveBeenLastCalledWith(expect.objectContaining({ target: null, visibility: 'HOUSEHOLD', members: [], expectedVersion: 3 }), 'request-1');
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('mom-day'));
  await screen.unmount();

  // D-11: the birthday of someone outside the household is the family's to edit, but only its owner says whose it is.
  jest.clearAllMocks();
  jest.mocked(listHouseholdMembers).mockResolvedValue(family);
  jest.mocked(useMemberNames).mockReturnValue(names);
  jest.mocked(updateDeadline).mockResolvedValue({ household_id: 'home', deadline_id: 'gran', version: 2, rescheduled: false, tasks_unassigned: 0 });
  const shared = stored({ deadline_id: 'gran', title: '외할머니 생신', target_member_id: null, visibility: 'HOUSEHOLD', members: [], owner_id: mom,
    can_share: false, allowed_assignees: ['me-account', mom, kid], version: 1, description: null });
  await show(<BirthdayForm householdId="home" deadline={shared} onSaved={onSaved} onCancel={jest.fn()} />);
  expect(await screen.findByText('누구의 생일: 가족 공간에 없는 사람 (등록한 사람만 바꿀 수 있어요)')).toBeTruthy();
  expect(screen.queryByLabelText(whose)).toBeNull();
  expect(await screen.findByText('가족 모두가 보고, 가족 모두에게 미리 알려요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText(nameField), '외할머니 팔순');
  await save();
  expect(updateDeadline).toHaveBeenLastCalledWith(expect.objectContaining({
    deadlineId: 'gran', expectedVersion: 1, title: '외할머니 팔순', target: null, visibility: 'HOUSEHOLD', members: [],
  }), expect.any(String));
  await waitFor(() => expect(onSaved).toHaveBeenLastCalledWith('gran'));
  await screen.unmount();

  // Data another client could have made: a family-wide birthday of a member is shown by name, and stays as stored.
  const named = stored({ deadline_id: 'kid-day', title: '하준 생일', target_member_id: kid, visibility: 'HOUSEHOLD', members: [], owner_id: mom, can_share: false });
  await show(<BirthdayForm householdId="home" deadline={named} onSaved={onSaved} onCancel={jest.fn()} />);
  expect(await screen.findByText('누구의 생일: 하준 (등록한 사람만 바꿀 수 있어요)')).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState.disabled).toBe(false));
  // It stays the whole family's, so the form does not say it is kept from the one it names.
  expect(screen.getByText('가족 모두가 보고, 가족 모두에게 미리 알려요.')).toBeTruthy();
  expect(screen.queryByText(/하준님에게는 이 생일과/)).toBeNull();
  await save();
  expect(updateDeadline).toHaveBeenLastCalledWith(expect.objectContaining({ deadlineId: 'kid-day', target: kid, visibility: 'HOUSEHOLD', members: [] }), expect.any(String));
});

test('a stored day that has passed and a stored unusual reminder stay as they are while something else is changed', async () => {
  const onSaved = jest.fn();
  const onCancel = jest.fn();
  const passed = addDays(today, -3);
  // A day that changes each year has passed and waits for its next date; one of its reminders is not among the usual choices.
  const lunar = stored({ deadline_id: 'gran', title: '외할머니 생신', target_member_id: null, visibility: 'HOUSEHOLD', members: [], expires_on: passed,
    status: 'EXPIRED', days_left: -3, repeat_value: null, repeat_unit: null, reminders: [0, 10], allowed_assignees: ['me-account', mom, kid] });
  jest.mocked(updateDeadline).mockResolvedValue({ household_id: 'home', deadline_id: 'gran', version: 4, rescheduled: false, tasks_unassigned: 0 });
  await show(<BirthdayForm householdId="home" deadline={lunar} onSaved={onSaved} onCancel={onCancel} />);
  expect(await (await findGroup(whose)).findByRole('radio', { name: '가족 공간에 없는 사람', checked: true })).toBeTruthy();
  expect(screen.getByRole('radio', { name: '아니요 (음력 등)', checked: true })).toBeTruthy();
  // The unusual time stands in its place among the usual ones, checked, so it can be seen and taken off.
  expect(screen.getAllByRole('checkbox').map((box) => [box.props.accessibilityLabel, box.props.accessibilityState.checked])).toEqual([
    ['30일 전', false], ['14일 전', false], ['10일 전', true], ['7일 전', false], ['3일 전', false], ['1일 전', false], ['당일', true],
  ]);
  // A time taken off and put back leaves the form as it was, so leaving has nothing to ask about.
  await fireEvent.press(screen.getByRole('checkbox', { name: '당일' }));
  expect(screen.getByRole('checkbox', { name: '당일', checked: false })).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: '당일' }));
  await fireEvent.press(screen.getByRole('button', { name: '취소' }));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('header', { name: '작성 중인 내용을 버릴까요?' })).toBeNull();
  // The passed day was saved before, so the memo can change here without the next date being set.
  expect(screen.getByText(`${formatDay(passed, today)} · D+3 · 지난 날짜예요.`)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('메모 (선택, 예: 갖고 싶어 한 것)'), '꽃바구니');
  await save();
  expect(screen.queryByText('지난 날짜예요. 다가오는 생일 날짜를 입력해 주세요.')).toBeNull();
  expect(updateDeadline).toHaveBeenLastCalledWith(expect.objectContaining({
    deadlineId: 'gran', expectedVersion: 3, expiresOn: passed, repeatEnabled: false, reminders: [0, 10], description: '꽃바구니', target: null,
    visibility: 'HOUSEHOLD', members: [],
  }), 'request-1');
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('gran'));
});

test('the form is not saved before the family is read, and says so when it cannot be', async () => {
  let answer: (rows: HouseholdMember[]) => void = () => undefined;
  jest.mocked(listHouseholdMembers).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; })).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue(family);
  await show(<BirthdayForm householdId="home" deadline={stored()} onSaved={jest.fn()} onCancel={jest.fn()} />);
  // Who reads it is worked out from the members, so an unread list must not turn a kept birthday into the family's.
  expect(screen.getByText('가족 목록을 불러오고 있어요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState.disabled).toBe(true);
  expect(screen.queryByLabelText(whose)).toBeNull();
  expect(screen.queryByText(/가족 모두가 보는 생일이 돼요/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(updateDeadline).not.toHaveBeenCalled();
  answer(family);
  expect(await (await findGroup(whose)).findByRole('radio', { name: '엄마', checked: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState.disabled).toBe(false);
  await screen.unmount();

  await show(<BirthdayForm householdId="home" onSaved={jest.fn()} onCancel={jest.fn()} />);
  expect(await screen.findByRole('button', { name: '가족 목록 다시 불러오기' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '저장' }).props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(screen.getByRole('button', { name: '가족 목록 다시 불러오기' }));
  expect(await (await findGroup(whose)).findByRole('radio', { name: '엄마' })).toBeTruthy();
});

test('EXP-002 picks the form by what is made or edited; the expiry form does not offer a birthday', async () => {
  const later = addDays(today, 30);
  await show(<NewDeadline householdId="home" initialCategory="BIRTHDAY" initialExpiresOn={later} onSaved={jest.fn()} onCancel={jest.fn()} />);
  expect(screen.getByLabelText(dayField).props.value).toBe(later);
  expect(screen.queryByLabelText('기한 이름 (예: 자동차 보험)')).toBeNull();
  await screen.unmount();

  await show(<NewDeadline householdId="home" initialCategory="CAR" onSaved={jest.fn()} onCancel={jest.fn()} />);
  expect(await screen.findByRole('radio', { name: '자동차', checked: true })).toBeTruthy();
  expect(group('카테고리').getAllByRole('radio').map((choice) => choice.props.accessibilityLabel)).toEqual(['보험', '자동차', '계약', '문서', '기타']);
  expect(screen.queryByLabelText(nameField)).toBeNull();
  await screen.unmount();

  jest.mocked(getDeadline).mockResolvedValue(stored());
  await show(<EditDeadline householdId="home" deadlineId="mom-day" onSaved={jest.fn()} onCancel={jest.fn()} onDeleted={jest.fn()} />);
  expect((await screen.findByLabelText(nameField)).props.value).toBe('엄마 생일');
  expect(screen.getByRole('button', { name: '생일 삭제' })).toBeTruthy();
  expect(screen.queryByLabelText('기한 이름 (예: 자동차 보험)')).toBeNull();
  await screen.unmount();

  const onCancel = jest.fn();
  jest.mocked(getDeadline).mockResolvedValue(stored({ owner_id: kid, members: ['me-account'], can_edit: false, can_share: false }));
  await show(<EditDeadline householdId="home" deadlineId="mom-day" onSaved={jest.fn()} onCancel={onCancel} onDeleted={jest.fn()} />);
  expect(await screen.findByText('이 생일은 등록한 사람만 수정할 수 있어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '돌아가기' }));
  expect(onCancel).toHaveBeenCalled();
});

test('EXP-001 offers the birthday form, words a birthday row, filters to birthdays and says when there are none', async () => {
  const onOpen = jest.fn();
  const onAdd = jest.fn();
  const onAddBirthday = jest.fn();
  const birthday = row();
  const car = row({ deadline_id: 'car', category: 'CAR', title: '자동차 검사', expires_on: addDays(today, 5), days_left: 5, target_member_id: null,
    visibility: 'HOUSEHOLD', reminder_to: 'me-account' });
  jest.mocked(listDeadlines).mockImplementation(async ({ filters }) => {
    if (filters.category === 'BIRTHDAY' && filters.status === 'EXPIRED') return { rows: [], next: null };
    if (filters.category === 'BIRTHDAY') return { rows: [{ ...birthday, total_count: 1 }], next: null };
    return { rows: [car, birthday], next: null };
  });
  await show(<DeadlineList householdId="home" onOpen={onOpen} onAdd={onAdd} onAddBirthday={onAddBirthday} />);

  const birthdayRow = await screen.findByRole('button', { name: `엄마 생일, 생일 ${formatDay(soon, today)} · D-10 · 곧 생일 · 대상 엄마 · 선택한 가족만` });
  expect(screen.getByText('만료일·생일 2개')).toBeTruthy();
  // The due count is the server's, and it leaves birthdays out.
  expect(screen.getByText('만료 임박·만료됨 1개')).toBeTruthy();
  await fireEvent.press(birthdayRow);
  expect(onOpen).toHaveBeenCalledWith(birthday);
  await fireEvent.press(screen.getByRole('button', { name: '가족 생일 등록' }));
  expect(onAddBirthday).toHaveBeenCalledTimes(1);
  expect(onAdd).not.toHaveBeenCalled();
  expect(addButtons()).toEqual(['만료 추가', '가족 생일 등록']);
  expect(statusNames()).toEqual(['전체', '만료 임박', '만료됨', '여유 있음']);
  expect(screen.getByLabelText('만료일 검색 (이름·메모)')).toBeTruthy();

  await fireEvent.press(group('카테고리').getByRole('radio', { name: '생일' }));
  expect(await screen.findByText('생일 1개')).toBeTruthy();
  // Among birthdays the states and the search are named for them: a birthday does not expire.
  expect(statusNames()).toEqual(['전체', '곧 생일', '지난 생일', '여유 있음']);
  expect(screen.getByLabelText('생일 검색 (이름·메모)')).toBeTruthy();
  expect(screen.queryByLabelText('만료일 검색 (이름·메모)')).toBeNull();
  expect(listDeadlines).toHaveBeenLastCalledWith(expect.objectContaining({ filters: expect.objectContaining({ category: 'BIRTHDAY' }) }));
  expect(screen.queryByText(/만료 임박·만료됨/)).toBeNull();
  expect(screen.queryByText('한 달 안에 만료될 게 없어요.')).toBeNull();
  expect(screen.queryByRole('button', { name: /^자동차 검사, / })).toBeNull();
  await fireEvent.press(group('상태').getByRole('radio', { name: '곧 생일' }));
  expect(await screen.findByText('곧 생일 · 생일 1개')).toBeTruthy();
  expect(listDeadlines).toHaveBeenLastCalledWith(expect.objectContaining({ filters: expect.objectContaining({ category: 'BIRTHDAY', status: 'DUE_SOON' }) }));
  await fireEvent.press(group('상태').getByRole('radio', { name: '지난 생일' }));
  expect(await screen.findByText('조건에 맞는 생일이 없어요.')).toBeTruthy();
  expect(listDeadlines).toHaveBeenLastCalledWith(expect.objectContaining({ filters: expect.objectContaining({ category: 'BIRTHDAY', status: 'EXPIRED' }) }));
  expect(screen.getByText('지난 생일 · 생일 0개')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '검색·필터 초기화' }));
  expect(await screen.findByText('만료일·생일 2개')).toBeTruthy();
  expect(screen.getByText('만료 임박·만료됨 1개')).toBeTruthy();
  expect(statusNames()).toEqual(['전체', '만료 임박', '만료됨', '여유 있음']);
  expect(screen.getByLabelText('만료일 검색 (이름·메모)')).toBeTruthy();
  await screen.unmount();

  // The family tab opens the same list on the birthdays: their button comes first, and none yet is said kindly.
  jest.mocked(listDeadlines).mockClear();
  jest.mocked(listDeadlines).mockResolvedValue({ rows: [], next: null });
  await show(<DeadlineList householdId="home" initialCategory="BIRTHDAY" onOpen={onOpen} onAdd={onAdd} onAddBirthday={onAddBirthday} />);
  expect(await screen.findByText('아직 등록한 가족 생일이 없어요. 내 생일은 다른 가족에게만 보여요.')).toBeTruthy();
  expect(jest.mocked(listDeadlines).mock.calls[0][0].filters.category).toBe('BIRTHDAY');
  expect(group('카테고리').getByRole('radio', { name: '생일', checked: true })).toBeTruthy();
  expect(screen.getByText('생일 0개')).toBeTruthy();
  expect(addButtons()).toEqual(['가족 생일 등록', '만료 추가']);
  // Narrowed to a person or to a search, an empty list says that nothing matches, not that there are none yet.
  await fireEvent.press((await findGroup('대상 가족')).getByRole('radio', { name: '엄마' }));
  expect(await screen.findByText('대상 엄마 · 생일 0개')).toBeTruthy();
  expect(screen.getByText('조건에 맞는 생일이 없어요.')).toBeTruthy();
  expect(screen.queryByText(/아직 등록한 가족 생일이 없어요/)).toBeNull();
  await fireEvent.press(group('대상 가족').getByRole('radio', { name: '전체' }));
  expect(await screen.findByText(/아직 등록한 가족 생일이 없어요/)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('생일 검색 (이름·메모)'), '케이크');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByText("'케이크' 검색 · 생일 0개")).toBeTruthy();
  expect(screen.getByText('조건에 맞는 생일이 없어요.')).toBeTruthy();
  expect(screen.queryByText(/아직 등록한 가족 생일이 없어요/)).toBeNull();
  await fireEvent.changeText(screen.getByLabelText('생일 검색 (이름·메모)'), '');
  await fireEvent.press(screen.getByRole('button', { name: '검색' }));
  expect(await screen.findByText(/아직 등록한 가족 생일이 없어요/)).toBeTruthy();
  // Another category that is empty is not "no birthdays".
  await fireEvent.press(group('카테고리').getByRole('radio', { name: '보험' }));
  expect(await screen.findByText('조건에 맞는 만료일이 없어요.')).toBeTruthy();
  expect(screen.queryByText(/아직 등록한 가족 생일이 없어요/)).toBeNull();
  // The screen was opened for the birthdays, so its buttons stay where they were.
  expect(addButtons()).toEqual(['가족 생일 등록', '만료 추가']);
  await screen.unmount();

  // Without the birthday form (a caller that does not offer it) there is no button; an older server says the feature is not ready.
  jest.mocked(listDeadlines).mockRejectedValue({ code: '22023', message: 'INVALID_CATEGORY' });
  await show(<DeadlineList householdId="home" initialCategory="BIRTHDAY" onOpen={onOpen} onAdd={onAdd} />);
  expect(await screen.findByText('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '가족 생일 등록' })).toBeNull();
  expect(screen.getByRole('button', { name: '만료 추가' })).toBeTruthy();
});

test('EXP-003 for a kept birthday: its facts, ideas that open TSK-002 by name, nothing to renew, and who has not been let in yet', async () => {
  const onEdit = jest.fn();
  const onAddTask = jest.fn();
  const onCategory = jest.fn();
  const birthday = stored();
  jest.mocked(getDeadline).mockResolvedValue(birthday);
  jest.mocked(listHouseholdMembers).mockResolvedValue([...family, member(aunt, 'MEMBER', '2026-12-01T00:00:00Z')]);
  await show(detail({ onEdit, onAddTask, onCategory }));

  expect(await screen.findByRole('header', { name: '엄마 생일' })).toBeTruthy();
  for (const fact of [
    `생일 ${formatDay(soon, today)} · D-10 · 곧 생일`, '누구의 생일: 엄마', '보는 사람: 나, 하준 · 엄마님에게는 보이지 않아요',
    '알림: 7일 전, 당일 오전 9시 · 받는 가족 나, 하준', '해마다 같은 날로 자동으로 넘어가요.', '등록한 사람: 나', '등산화',
    '푸시 알림에는 생일 이름을 보이지 않고 일반 안내 문구로 보내요.',
  ]) expect(screen.getByText(fact)).toBeTruthy();
  expect(onCategory).toHaveBeenCalledWith('BIRTHDAY');
  // Everyone who reads it is reminded, so "nobody to remind" (no assignee, `reminder_to` empty) is not a birthday's worry.
  expect(screen.queryByText(/알림을 보낼 사람이 없어요/)).toBeNull();
  expect(screen.queryByText(/^대상:|^갱신 담당:|^공개 범위:|^반복:/)).toBeNull();
  // A yearly birthday that has not come has nothing to renew, and no history to show.
  for (const name of ['갱신 완료', '다음 생일로 넘기기']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByText(/생일이 지났어요/)).toBeNull();
  for (const name of ['갱신 이력', '날짜를 넘긴 기록', '다음 생일 날짜 정하기']) expect(screen.queryByRole('header', { name })).toBeNull();
  expect(await screen.findByText('새로 온 가족 구성원 aunt-acc님에게는 아직 이 생일이 보이지 않아요. 수정에서 저장하면 함께 볼 수 있어요.')).toBeTruthy();

  expect(await screen.findByText('아직 준비할 일이 없어요.')).toBeTruthy();
  // S22-G-B: a picture beside it, hidden from screen readers, and not the gift of the idea chips below.
  expect(screen.getByText('🎈', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByText('🎈')).toBeNull();
  expect(ideaChips()).toEqual(['선물 준비, 준비할 일로 만들기', '케이크 예약, 준비할 일로 만들기', '미역국 끓이기, 준비할 일로 만들기', '편지 쓰기, 준비할 일로 만들기']);
  await fireEvent.press(screen.getByRole('button', { name: '케이크 예약, 준비할 일로 만들기' }));
  expect(onAddTask).toHaveBeenLastCalledWith(birthday, '케이크 예약');
  await fireEvent.press(screen.getByRole('button', { name: '준비할 일 만들기' }));
  expect(onAddTask.mock.lastCall).toEqual([birthday]);
  expect(screen.getByText('준비할 일은 이 생일을 볼 수 있는 가족만 보고 맡을 수 있어요. 엄마님에게는 보이지 않아요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '수정' }));
  expect(onEdit).toHaveBeenCalledWith(birthday);
  expect(screen.getByRole('button', { name: '생일 삭제' })).toBeTruthy();
  await screen.unmount();

  // An idea already made is not offered again, so none is offered until the tasks are read.
  let answerTasks: (rows: Awaited<ReturnType<typeof listDeadlineTasks>>) => void = () => undefined;
  jest.mocked(listHouseholdMembers).mockResolvedValue(family);
  jest.mocked(listDeadlineTasks).mockReturnValue(new Promise((resolve) => { answerTasks = resolve; }));
  jest.mocked(listDeadlineRenewals).mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
  await show(detail());
  expect(await screen.findByText('준비할 일을 불러오고 있어요.')).toBeTruthy();
  expect(ideaChips()).toEqual([]);
  answerTasks([{ occurrence_id: 'o1', task_id: 't1', title: '선물 준비', status: 'READY', due_date: soon, due_time: null,
    assignees: [kid], completed_at: null }]);
  expect(await screen.findByRole('button', { name: /^선물 준비, 예정 · / })).toBeTruthy();
  expect(ideaChips()).toEqual(['케이크 예약, 준비할 일로 만들기', '미역국 끓이기, 준비할 일로 만들기', '편지 쓰기, 준비할 일로 만들기']);
  expect(screen.getByRole('button', { name: '준비할 일 만들기' })).toBeTruthy();
  expect(screen.queryByText(/^아직 준비할 일이 없어요/)).toBeNull();
  // Everyone here already reads it.
  expect(screen.queryByText(/^새로 온 가족/)).toBeNull();
  // A birthday shows no history while it has none, but a history that could not be read says so and can be tried again.
  expect(await screen.findByRole('header', { name: '날짜를 넘긴 기록' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '이력 다시 불러오기' }));
  await waitFor(() => expect(screen.queryByRole('header', { name: '날짜를 넘긴 기록' })).toBeNull());
  await screen.unmount();

  // The ideas are a birthday's own: an expiry has the plain button only.
  jest.mocked(getDeadline).mockResolvedValue(stored({ deadline_id: 'car', category: 'CAR', title: '자동차 검사', target_member_id: null, visibility: 'HOUSEHOLD',
    members: [], allowed_assignees: ['me-account', mom, kid], reminder_to: 'me-account', description: null }));
  jest.mocked(listDeadlineTasks).mockResolvedValue([]);
  await show(detail());
  expect(await screen.findByText('아직 준비할 일이 없어요.')).toBeTruthy();
  expect(ideaChips()).toEqual([]);
  expect(screen.getByRole('button', { name: '준비할 일 만들기' })).toBeTruthy();
});

test('EXP-003 once a birthday has passed: a yearly one moves on by itself; a day that changes is entered, later than the last, with hearts', async () => {
  const past = addDays(today, -2);
  const next = addDays(today, 352);
  jest.mocked(getDeadline).mockResolvedValue(stored({ expires_on: past, status: 'EXPIRED', days_left: -2 }));
  await show(detail());
  expect(await screen.findByText('생일이 지났어요. 곧 다음 해 같은 날로 넘어가요. 바로 바꾸려면 수정에서 저장해 주세요.')).toBeTruthy();
  expect(screen.getByText(`생일 ${formatDay(past, today)} · D+2 · 지난 생일`)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '다음 생일로 넘기기' })).toBeNull();
  await screen.unmount();

  // A day that changes each year: nothing to set before it has come.
  const lunar = stored({ repeat_value: null, repeat_unit: null, expires_on: past, status: 'EXPIRED', days_left: -2, round: 2 });
  jest.mocked(getDeadline).mockResolvedValue({ ...lunar, expires_on: soon, status: 'DUE_SOON', days_left: 10 });
  await show(detail());
  expect(await screen.findByText('해마다 날짜가 달라요. 생일이 지나면 다음 생일 날짜를 정해 주세요.')).toBeTruthy();
  expect(screen.queryByRole('header', { name: '다음 생일 날짜 정하기' })).toBeNull();
  expect(screen.queryByText(/생일이 지났어요/)).toBeNull();
  await screen.unmount();

  jest.mocked(getDeadline).mockClear();
  jest.mocked(getDeadline).mockResolvedValue(lunar);
  jest.mocked(listDeadlineRenewals).mockResolvedValue([{ renewal_id: 'r1', round: 1, previous_expires_on: addDays(today, -356), expires_on: past,
    renewed_by: kid, created_at: '2026-12-11T00:30:00Z' }]);
  jest.mocked(renewDeadline)
    .mockRejectedValueOnce({ code: 'PT409', message: 'ALREADY_RENEWED' })
    .mockResolvedValue({ household_id: 'home', deadline_id: 'mom-day', version: 4, renewal_id: 'r2', round: 3, expires_on: next, status: 'NORMAL',
      reminders_scheduled: 2 });
  await show(detail());
  expect(await screen.findByRole('header', { name: '다음 생일 날짜 정하기' })).toBeTruthy();
  expect(screen.getByText(`지난 생일은 ${formatDay(past, today)}이었어요.`)).toBeTruthy();
  expect(screen.queryByText(/생일이 지났어요/)).toBeNull();
  // The day moves each year, so "a year later" is not offered as it is for an expiry.
  expect(screen.queryByRole('button', { name: /^다음 생일: / })).toBeNull();
  expect(screen.queryByRole('button', { name: /기준 .*로 채우기$/ })).toBeNull();
  expect(await screen.findByRole('header', { name: '날짜를 넘긴 기록' })).toBeTruthy();
  expect(screen.getByText(`1회차: ${formatDay(addDays(today, -356), today)} → ${formatDay(past, today)} · 하준 · 기록 ${householdMoment('2026-12-11T00:30:00Z')}`)).toBeTruthy();
  expect(screen.queryByRole('header', { name: '갱신 이력' })).toBeNull();

  const field = '다음 생일 (예: 2028-05-03)';
  await fireEvent.press(screen.getByRole('button', { name: '다음 생일로 넘기기' }));
  expect(screen.getByText('다음 생일 날짜를 2028-05-03 형식으로 입력해 주세요.')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText(field), past);
  expect(screen.queryByText('다음 생일 날짜를 2028-05-03 형식으로 입력해 주세요.')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '다음 생일로 넘기기' }));
  expect(screen.getByText('다음 생일은 지금 날짜보다 뒤 날짜로 입력해 주세요.')).toBeTruthy();
  expect(renewDeadline).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText(field), next);
  await fireEvent.press(screen.getByRole('button', { name: '다음 생일로 넘기기' }));
  expect(renewDeadline).toHaveBeenLastCalledWith({ householdId: 'home', deadlineId: 'mom-day', expectedRound: 2, expiresOn: next }, 'request-1');
  expect(await screen.findByText('다른 가족이 이미 다음 생일 날짜를 정했어요. 최신 날짜를 확인해 주세요.')).toBeTruthy();
  await waitFor(() => expect(getDeadline).toHaveBeenCalledTimes(2));
  // S21-C: setting the next day is a renewal, so the family hearts follow (synthetic values).
  jest.mocked(getStickerBook).mockResolvedValue(parseStickerBook({ hearts: 14, today: 8, daily_limit: 10, stickers: [] }));
  await fireEvent.changeText(await screen.findByLabelText(field), next);
  await fireEvent.press(screen.getByRole('button', { name: '다음 생일로 넘기기' }));
  expect(await screen.findByText(`다음 생일은 ${formatDay(next, today)}로 정했어요. 알림도 새 날짜로 다시 잡았어요. 가족 하트 +2 (오늘 8/10).`)).toBeTruthy();
  await waitFor(() => expect(getDeadline).toHaveBeenCalledTimes(3));
});

test('EXP-003 for a reader who did not register it: read only, still preparing; a family-wide one has nobody it is kept from', async () => {
  const onCategory = jest.fn();
  jest.mocked(getDeadline).mockResolvedValue(stored({ owner_id: kid, members: ['me-account'], can_edit: false, can_share: false,
    status: 'EXPIRED', expires_on: addDays(today, -2), days_left: -2, repeat_value: null, repeat_unit: null }));
  jest.mocked(listHouseholdMembers).mockResolvedValue([...family, member(aunt, 'MEMBER', '2026-12-01T00:00:00Z')]);
  await show(detail({ onCategory }));
  expect(await screen.findByText('이 생일은 등록한 사람만 고칠 수 있어요. 준비할 일은 함께 만들고 진행할 수 있어요.')).toBeTruthy();
  expect(screen.getByText('보는 사람: 하준, 나 · 엄마님에게는 보이지 않아요')).toBeTruthy();
  expect(screen.getByText('등록한 사람: 하준')).toBeTruthy();
  for (const name of ['다음 생일로 넘기기', '수정', '생일 삭제', '만료일 삭제']) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByRole('header', { name: '다음 생일 날짜 정하기' })).toBeNull();
  expect(await screen.findByRole('button', { name: '선물 준비, 준비할 일로 만들기' })).toBeTruthy();
  // Only its owner can let a newcomer in, so nobody else is told to.
  await waitFor(() => expect(listDeadlineTasks).toHaveBeenCalled());
  expect(screen.queryByText(/^새로 온 가족/)).toBeNull();
  await screen.unmount();

  jest.mocked(getDeadline).mockResolvedValue(stored({ deadline_id: 'gran', title: '외할머니 생신', target_member_id: null, visibility: 'HOUSEHOLD',
    members: [], allowed_assignees: ['me-account', mom, kid, aunt], description: null }));
  await show(detail());
  expect(await screen.findByText('보는 사람: 가족 모두')).toBeTruthy();
  expect(screen.getByText('누구의 생일: 가족 공간에 없는 사람')).toBeTruthy();
  expect(screen.getByText('알림: 7일 전, 당일 오전 9시 · 받는 가족 나, 엄마, 하준, 구성원 aunt-acc')).toBeTruthy();
  expect(await screen.findByText('준비할 일은 이 생일을 볼 수 있는 가족만 보고 맡을 수 있어요.')).toBeTruthy();
  expect(screen.queryByText(/보이지 않아요/)).toBeNull();
  expect(screen.queryByText(/^새로 온 가족/)).toBeNull();

  // An expiry is told to the frame as what it is, and keeps its own words.
  await screen.unmount();
  onCategory.mockClear();
  jest.mocked(getDeadline).mockResolvedValue(stored({ category: 'DOCUMENT', title: '여권', target_member_id: null, visibility: 'HOUSEHOLD', members: [],
    assignee_id: 'me-account', reminder_to: 'me-account', allowed_assignees: ['me-account', mom, kid] }));
  await show(detail({ onCategory }));
  expect(await screen.findByRole('header', { name: '갱신 완료' })).toBeTruthy();
  expect(onCategory).toHaveBeenCalledWith('DOCUMENT');
  expect(screen.getByRole('header', { name: '갱신 이력' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '선물 준비, 준비할 일로 만들기' })).toBeNull();
  expect(screen.queryByText(/푸시 알림에는 생일 이름을/)).toBeNull();
});

test('TSK-002 for a birthday: it starts from the idea\'s name and the birthday\'s day, its person cannot be assigned, and it speaks of a birthday', async () => {
  const onSaved = jest.fn();
  jest.mocked(getDeadline).mockResolvedValue(stored());
  jest.mocked(createDeadlineTask)
    .mockRejectedValueOnce({ code: 'PT404', message: 'NOT_FOUND' })
    .mockRejectedValueOnce({ code: '22023', message: 'ASSIGNEE_NOT_ALLOWED' })
    .mockResolvedValue({ household_id: 'home', task_id: 't1', occurrence_id: 'o1', version: 1, deadline_id: 'mom-day' });
  await show(<NewTask householdId="home" deadlineId="mom-day" title="케이크 예약" onSaved={onSaved} onCancel={jest.fn()} />);
  expect(await screen.findByText('준비할 생일: 엄마 생일. 이 생일을 볼 수 있는 가족만 보고 맡을 수 있어요.')).toBeTruthy();
  expect(screen.getByLabelText('집안일 이름').props.value).toBe('케이크 예약');
  expect(screen.getByLabelText('기한 (선택, 예: 2026-03-01)').props.value).toBe(soon);
  expect((await screen.findAllByRole('checkbox')).map((box) => box.props.accessibilityLabel)).toEqual(['나', '하준']);
  await save();
  expect(createDeadlineTask).toHaveBeenLastCalledWith(expect.objectContaining({
    householdId: 'home', deadlineId: 'mom-day', title: '케이크 예약', dueDate: soon, assignees: ['me-account'], item: null,
  }), expect.any(String));
  expect(await screen.findByText('연결할 생일을 찾을 수 없어요. 삭제됐거나 볼 수 있는 범위가 바뀌었어요.')).toBeTruthy();
  await save();
  expect(await screen.findByText('생일 준비할 일은 그 생일을 볼 수 있는 가족만 담당할 수 있어요. 담당자를 다시 골라 주세요.')).toBeTruthy();
  await waitFor(() => expect(getDeadline).toHaveBeenCalledTimes(2));
  await save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledWith('o1'));
  await screen.unmount();

  // Past its day there is nothing to be ready by: the usual day (today) stands. Without an idea the name is empty.
  jest.mocked(getDeadline).mockResolvedValue(stored({ expires_on: addDays(today, -1), status: 'EXPIRED', days_left: -1 }));
  await show(<NewTask householdId="home" deadlineId="mom-day" onSaved={onSaved} onCancel={jest.fn()} />);
  expect((await screen.findByLabelText('기한 (선택, 예: 2026-03-01)')).props.value).toBe(today);
  expect(screen.getByLabelText('집안일 이름').props.value).toBe('');
  await screen.unmount();
  // On the day itself it is still to be ready today.
  jest.mocked(getDeadline).mockResolvedValue(stored({ expires_on: today, days_left: 0 }));
  await show(<NewTask householdId="home" deadlineId="mom-day" onSaved={onSaved} onCancel={jest.fn()} />);
  expect((await screen.findByLabelText('기한 (선택, 예: 2026-03-01)')).props.value).toBe(today);
  await screen.unmount();

  // An expiry's prep task keeps its words and its own starting day, with or without a name to start from.
  jest.mocked(getDeadline).mockResolvedValue(stored({ category: 'CONTRACT', title: '전세 계약', target_member_id: null }));
  await show(<NewTask householdId="home" deadlineId="mom-day" title="집주인 연락" onSaved={onSaved} onCancel={jest.fn()} />);
  expect(await screen.findByText('준비할 만료일: 전세 계약. 이 만료일을 볼 수 있는 가족만 보고 맡을 수 있어요.')).toBeTruthy();
  expect(screen.getByLabelText('집안일 이름').props.value).toBe('집주인 연락');
  expect(screen.getByLabelText('기한 (선택, 예: 2026-03-01)').props.value).toBe(today);
  await screen.unmount();

  // Someone chosen who can no longer read the birthday is named so, and refused before the server is asked.
  jest.mocked(createDeadlineTask).mockClear();
  await show(<TaskForm householdId="home" deadline={{ id: 'mom-day', title: '엄마 생일', allowedAssignees: [kid], birthday: true }} initialTitle="편지 쓰기"
    onSaved={onSaved} onCancel={jest.fn()} />);
  const revoked = await screen.findByRole('checkbox', { name: '나 (이 생일을 볼 수 없음)', checked: true });
  await save();
  expect(screen.getByText('이 생일을 볼 수 있는 가족만 담당할 수 있어요. 볼 수 없는 담당자를 빼 주세요.')).toBeTruthy();
  expect(createDeadlineTask).not.toHaveBeenCalled();
  await fireEvent.press(revoked);
  expect(screen.queryByRole('checkbox', { name: '나 (이 생일을 볼 수 없음)' })).toBeNull();
});
