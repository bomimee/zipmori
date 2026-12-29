import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { listHouseholdMembers, type HouseholdMember } from '@/features/household/household';
import { useMemberNames } from '@/features/household/MemberNames';
import { fillTaskOccurrences, setTaskRepeat, type RepeatDraft } from '@/features/tasks/repeat';
import { createTask, createTaskRequestId, deleteTask, getTask, listTasks, type Task, type TaskSummary } from '@/features/tasks/tasks';
import { householdToday } from '@/shared/dates';
import { StarterKit } from '../StarterKit';
import { starterConsumables, starterDeadlines } from '../starter';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('@/features/tasks/tasks', () => ({
  ...jest.requireActual('@/features/tasks/tasks'), createTask: jest.fn(), createTaskRequestId: jest.fn(), listTasks: jest.fn(),
  deleteTask: jest.fn(), getTask: jest.fn(),
}));
jest.mock('@/features/tasks/repeat', () => ({
  ...jest.requireActual('@/features/tasks/repeat'), setTaskRepeat: jest.fn(), fillTaskOccurrences: jest.fn(),
}));
jest.mock('@/features/household/household', () => ({ ...jest.requireActual('@/features/household/household'), listHouseholdMembers: jest.fn() }));
jest.mock('@/features/household/MemberNames', () => ({ ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: jest.fn() }));

const member = (user_id: string, role: HouseholdMember['role'], joined_at: string): HouseholdMember => ({ household_id: 'home', user_id, role, joined_at });
const members = [member('other-account-id', 'ADMIN', '2026-01-01T00:00:00Z'), member('me-account', 'MEMBER', '2026-02-01T00:00:00Z')];
const listed = (title: string, repeating = true) => ({
  occurrence_id: `o-${title}`, task_id: `t-${title}`, title, repeating, status: 'READY', due_date: '2026-12-23', due_time: null, version: 1,
}) as TaskSummary;
const callbacks = () => ({ onViewTasks: jest.fn(), onAddDeadline: jest.fn(), onAddConsumable: jest.fn() });
const show = (actions = callbacks()) => render(<StarterKit householdId="home" {...actions} />);
/** A chore's switch, named by the chore and the line under it. */
const chore = (name: string) => screen.getByRole('switch', { name });
/** A chore that is registered: its switch is on, and the line under it says how it stands (S24-H). */
const registered = (name: string) => {
  expect(chore(name)).toBeEnabled();
  expect(chore(name).props.accessibilityState).toMatchObject({ checked: true });
  return chore(name);
};
const days = (title: string) => within(screen.getByLabelText(`${title} 요일 (1개 이상)`));
const every = (title: string) => within(screen.getByLabelText(`${title} 반복`));
const assignee = (name: string) => within(screen.getByLabelText('담당자 (새로 켠 일 모두)')).getByRole('checkbox', { name });
const button = (name: string) => screen.getByRole('button', { name });
/** What the household in these tests chooses for each chore: nothing is filled in for it (S24-C). */
const rhythms: Record<string, { every: string; interval?: string; days?: string[]; day?: string }> = {
  '청소기 돌리기': { every: '매주', days: ['토'] }, '화장실 청소': { every: '매주', days: ['토'] }, '음식물 쓰레기 버리기': { every: '매일', interval: '2' },
  '빨래 돌리기': { every: '매주', days: ['수', '토'] }, '화분 물주기': { every: '매주', days: ['일'] }, '관리비 내기': { every: '매월', day: '25' },
  '가계부 정리': { every: '매월', day: '31' },
};
const intervals: Record<string, string> = { 매일: '며칠마다 (1이면 매일)', 매주: '몇 주마다 (1이면 매주)', 매월: '몇 달마다 (1이면 매월)' };
const pick = async (...titles: string[]) => {
  await screen.findByRole('switch', { name: titles[0] });
  for (const title of titles) {
    const rhythm = rhythms[title];
    await fireEvent.press(chore(title));
    await fireEvent.press(every(title).getByRole('radio', { name: rhythm.every }));
    if (rhythm.interval) await fireEvent.changeText(screen.getByLabelText(`${title} ${intervals[rhythm.every]}`), rhythm.interval);
    for (const day of rhythm.days ?? []) await fireEvent.press(days(title).getByRole('checkbox', { name: day }));
    if (rhythm.day) await fireEvent.changeText(screen.getByLabelText(`${title} 반복할 날짜 (1~31일)`), rhythm.day);
  }
};
const draft = (extra: Partial<RepeatDraft>): RepeatDraft => ({
  enabled: true, frequency: 'WEEKLY', interval: '1', weekdays: [], dayOfMonth: '', endType: 'NEVER', endDate: '', notifyBefore: '0',
  assign: 'FIXED', rotation: [], ...extra,
});
// S23-K: each chore suggests its picture.
const pictures: Record<string, string> = { '화장실 청소': 'TOILET', '음식물 쓰레기 버리기': 'TRASH', '관리비 내기': 'MONEY', '화분 물주기': 'PLANT', '가계부 정리': 'MONEY' };
const taskValues = (title: string, dueDate: string, assignees = ['me-account']) => ({
  householdId: 'home', title, description: '', priority: 'NORMAL', dueDate, dueTime: '', assignees, item: null, notify: true, picture: pictures[title],
});
/** A suggested picture is left out by a server that keeps none yet (S23-K). */
const suggested = { dropUnknownPicture: true };
// A synthetic version per task, so the repeat is seen to start from the receipt of its own task.
const versions: Record<string, number> = { '화장실 청소': 3, '음식물 쓰레기 버리기': 4, '관리비 내기': 5 };
const receipt = (title: string) => ({ household_id: 'home', task_id: `t-${title}`, occurrence_id: `o-${title}`, version: versions[title] ?? 1 });
const repeatReceipt = (occurrenceId: string) => ({
  household_id: 'home', occurrence_id: occurrenceId, task_id: 't', rule_id: 'rule', version: 2, generated: 13, removed: 0,
});
const offline = () => new Error('Network request failed');
const offlineText = '네트워크를 확인하고 다시 시도해 주세요.';
const createIds = (title: string) => jest.mocked(createTask).mock.calls.filter(([values]) => values.title === title).map(([, id]) => id);
const dues = () => jest.mocked(createTask).mock.calls.map(([values]) => [values.title, values.dueDate]);

// What the stand-in server was asked, in order.
let order: string[] = [];
// The app coming back to the front, which reads the family and what repeats again.
let foregroundListeners: ((state: AppStateStatus) => void)[] = [];
const returnToApp = () => act(async () => { for (const listener of foregroundListeners) listener('active'); });
beforeEach(() => {
  jest.resetAllMocks();
  // Only the clock is replaced; timers and promises run as usual. Noon in Seoul on Wednesday 2026-12-23.
  jest.useFakeTimers({
    now: new Date('2026-12-23T03:00:00Z'),
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
      'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
  foregroundListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    foregroundListeners.push(listener);
    return { remove: jest.fn() };
  });
  order = [];
  let request = 0;
  jest.mocked(createTaskRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(listHouseholdMembers).mockResolvedValue(members);
  jest.mocked(useMemberNames).mockReturnValue(new Map());
  jest.mocked(fillTaskOccurrences).mockResolvedValue({ household_id: 'home', through: '2027-03-23', generated: 0 });
  jest.mocked(listTasks).mockResolvedValue({ rows: [], next: null });
  jest.mocked(getTask).mockRejectedValue(offline());
  jest.mocked(createTask).mockImplementation(async (values) => {
    order.push(`create ${values.title}`);
    return receipt(values.title);
  });
  jest.mocked(setTaskRepeat).mockImplementation(async (input) => {
    order.push(`repeat ${input.occurrenceId}`);
    return repeatReceipt(input.occurrenceId);
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('S23-C lists the chores by name only, with nothing filled in; one the household already repeats is on, and nothing is sent until something is turned on', async () => {
  // Names compare without regard to spaces; a one-off task of the same name is not in the way.
  jest.mocked(listTasks).mockResolvedValue({ rows: [listed(' 청소기  돌리기'), listed('분리수거 내놓기', false)], next: null });
  await show();
  await screen.findByLabelText('청소기 돌리기, 반복 중이에요');
  expect(registered('청소기 돌리기, 반복 중이에요')).toBeTruthy();
  for (const name of [
    '화장실 청소', '이불 빨래', '냉장고 정리', '분리수거 내놓기', '음식물 쓰레기 버리기', '빨래 돌리기', '화분 물주기', '관리비 내기', '가계부 정리',
  ]) {
    expect(chore(name)).toBeEnabled();
    expect(chore(name).props.accessibilityState).toMatchObject({ checked: false });
  }
  // S24-C: how often is asked only of what is picked.
  expect(screen.queryAllByRole('radio')).toHaveLength(0);
  expect(screen.getByText('켠 일마다 얼마나 자주 할지 골라서 한 번에 등록해요. 끄면 반복이 멈춰요.')).toBeTruthy();
  // S24-H: a switch for every one, on for what already repeats.
  expect(screen.getAllByRole('switch')).toHaveLength(10);
  expect(screen.queryByRole('button', { name: /취소/ })).toBeNull();
  expect(screen.getAllByRole('header').map((heading) => heading.props.children))
    .toEqual(['자주 하는 집안일', '청소', '버리기', '빨래·돌보기', '돈·정리', '만료일·소모품도 챙기기']);
  // The chores go to me unless someone else is chosen.
  expect(within(screen.getByLabelText('담당자 (새로 켠 일 모두)')).getByRole('checkbox', { name: '나', checked: true })).toBeTruthy();
  expect(within(screen.getByLabelText('담당자 (새로 켠 일 모두)')).getByRole('checkbox', { name: '구성원 other-ac', checked: false })).toBeTruthy();
  expect(button('새로 할 일을 켜 주세요')).toBeDisabled();
  await fireEvent.press(button('새로 할 일을 켜 주세요'));
  expect(screen.queryByRole('button', { name: '집안일 보기' })).toBeNull();
  expect(createTask).not.toHaveBeenCalled();
  expect(setTaskRepeat).not.toHaveBeenCalled();
});

test('S23-C registers what was picked in one go: each chore as a task due on its first day, then its repeat from that task', async () => {
  const actions = callbacks();
  await show(actions);
  await pick('관리비 내기', '화장실 청소', '음식물 쓰레기 버리기');
  expect(chore('화장실 청소, 매주 토 · 등록 전').props.accessibilityState).toMatchObject({ checked: true });
  // Only a weekly chore has days to choose.
  expect(days('화장실 청소').getByRole('checkbox', { name: '토', checked: true })).toBeTruthy();
  expect(screen.queryByLabelText('관리비 내기 요일 (1개 이상)')).toBeNull();
  expect(screen.queryByLabelText('음식물 쓰레기 버리기 요일 (1개 이상)')).toBeNull();
  expect(listTasks).toHaveBeenCalledTimes(1);

  await fireEvent.press(button('새로 켠 3개 등록'));
  expect(await screen.findByText('집안일 3개를 등록했어요.')).toBeTruthy();
  // In the catalogue's order whatever the order of picking, each task before its repeat.
  expect(order).toEqual([
    'create 화장실 청소', 'repeat o-화장실 청소', 'create 음식물 쓰레기 버리기', 'repeat o-음식물 쓰레기 버리기', 'create 관리비 내기', 'repeat o-관리비 내기',
  ]);
  // Wednesday the 23rd: the nearest Saturday, today, and the 25th still ahead this month.
  expect(jest.mocked(createTask).mock.calls).toEqual([
    [taskValues('화장실 청소', '2026-12-26'), 'request-1', suggested],
    [taskValues('음식물 쓰레기 버리기', '2026-12-23'), 'request-3', suggested],
    [taskValues('관리비 내기', '2026-12-25'), 'request-5', suggested],
  ]);
  expect(jest.mocked(setTaskRepeat).mock.calls).toEqual([
    [{ householdId: 'home', occurrenceId: 'o-화장실 청소', expectedVersion: 3, draft: draft({ weekdays: [6] }) }, 'request-2'],
    [{ householdId: 'home', occurrenceId: 'o-음식물 쓰레기 버리기', expectedVersion: 4, draft: draft({ frequency: 'DAILY', interval: '2' }) }, 'request-4'],
    [{ householdId: 'home', occurrenceId: 'o-관리비 내기', expectedVersion: 5, draft: draft({ frequency: 'MONTHLY', dayOfMonth: '25' }) }, 'request-6'],
  ]);

  // What was registered is ticked off for good, and what repeats is read again.
  for (const name of ['화장실 청소, 등록했어요', '음식물 쓰레기 버리기, 등록했어요', '관리비 내기, 등록했어요']) {
    expect(registered(name)).toBeTruthy();
  }
  expect(screen.queryByLabelText('화장실 청소 반복')).toBeNull();
  expect(chore('화분 물주기')).toBeEnabled();
  expect(button('새로 할 일을 켜 주세요')).toBeDisabled();
  await waitFor(() => expect(listTasks).toHaveBeenCalledTimes(2));
  expect(actions.onViewTasks).not.toHaveBeenCalled();
  await fireEvent.press(button('집안일 보기'));
  expect(actions.onViewTasks).toHaveBeenCalledTimes(1);
  // Picking another chore clears the last result.
  await fireEvent.press(chore('화분 물주기'));
  expect(screen.queryByText('집안일 3개를 등록했어요.')).toBeNull();
  expect(button('새로 켠 1개 등록')).toBeEnabled();
});

test('S24-C how often is the household\'s to say: until it is chosen nothing is sent, and what is chosen sets the first day and the rule', async () => {
  await show();
  await fireEvent.press(await screen.findByRole('switch', { name: '분리수거 내놓기' }));
  // Nothing is chosen for the household, not even the kind.
  expect(every('분리수거 내놓기').getAllByRole('radio', { checked: false }).map((radio) => radio.props.accessibilityLabel)).toEqual(['한 번만', '매일', '매주', '매월']);
  // The chore's name is read with its choices but not shown again above them.
  expect(screen.getByText('반복')).toBeTruthy();
  expect(screen.queryByText('분리수거 내놓기 반복')).toBeNull();
  await fireEvent.press(button('새로 켠 1개 등록'));
  expect(await screen.findByText('얼마나 자주 할지 골라 주세요.')).toBeTruthy();
  // Said beside the button too: the choices may be far above it.
  expect(screen.getByText('얼마나 자주 할지 정해 주세요: 분리수거 내놓기')).toBeTruthy();
  expect(createTask).not.toHaveBeenCalled();

  await fireEvent.press(every('분리수거 내놓기').getByRole('radio', { name: '매주' }));
  expect(screen.queryByText('얼마나 자주 할지 골라 주세요.')).toBeNull();
  expect(screen.queryByText('얼마나 자주 할지 정해 주세요: 분리수거 내놓기')).toBeNull();
  // The kind alone is not a rhythm: no day is guessed. On, but not registered yet (S24-H).
  expect(chore('분리수거 내놓기, 등록 전')).toBeTruthy();
  expect(days('분리수거 내놓기').getAllByRole('checkbox', { checked: false })).toHaveLength(7);
  await fireEvent.press(button('새로 켠 1개 등록'));
  expect(await screen.findByText('매주 반복은 요일을 1개 이상 골라 주세요.')).toBeTruthy();
  // Taken out and back in, the message is gone.
  await fireEvent.press(chore('분리수거 내놓기, 등록 전'));
  expect(screen.queryByText('얼마나 자주 할지 정해 주세요: 분리수거 내놓기')).toBeNull();
  await fireEvent.press(chore('분리수거 내놓기'));
  expect(screen.queryByText('매주 반복은 요일을 1개 이상 골라 주세요.')).toBeNull();
  await fireEvent.press(days('분리수거 내놓기').getByRole('checkbox', { name: '금' }));
  await fireEvent.press(days('분리수거 내놓기').getByRole('checkbox', { name: '화' }));
  expect(chore('분리수거 내놓기, 매주 화·금 · 등록 전').props.accessibilityState).toMatchObject({ checked: true });

  // Each chore has its own: a monthly one needs its day, which is not guessed either.
  await fireEvent.press(chore('냉장고 정리'));
  await fireEvent.press(every('냉장고 정리').getByRole('radio', { name: '매월' }));
  expect(screen.getByLabelText('냉장고 정리 반복할 날짜 (1~31일)').props.value).toBe('');
  await fireEvent.press(button('새로 켠 2개 등록'));
  expect(await screen.findByText('얼마나 자주 할지 정해 주세요: 냉장고 정리')).toBeTruthy();
  expect(screen.getAllByText('반복할 날짜는 1~31일 사이로 입력해 주세요.')).toHaveLength(1);
  expect(createTask).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByLabelText('냉장고 정리 반복할 날짜 (1~31일)'), '15');
  expect(chore('냉장고 정리, 매월 15일 · 등록 전')).toBeTruthy();

  await fireEvent.press(button('새로 켠 2개 등록'));
  expect(await screen.findByText('집안일 2개를 등록했어요.')).toBeTruthy();
  // Wednesday the 23rd: the 15th has passed; of Tuesday and Friday, Friday the 25th comes first.
  expect(dues()).toEqual([['냉장고 정리', '2027-01-15'], ['분리수거 내놓기', '2026-12-25']]);
  expect(jest.mocked(setTaskRepeat).mock.calls.map(([input]) => input.draft))
    .toEqual([draft({ frequency: 'MONTHLY', dayOfMonth: '15' }), draft({ weekdays: [2, 5] })]);
});

test('S24-C a chore can be done just once: it is a task for today and no repeat is sent; another kind starts at every one again', async () => {
  await show();
  await pick('음식물 쓰레기 버리기');
  expect(chore('음식물 쓰레기 버리기, 2일마다 · 등록 전')).toBeTruthy();
  // 2 days apart does not become 2 weeks apart.
  await fireEvent.press(every('음식물 쓰레기 버리기').getByRole('radio', { name: '매주' }));
  expect(screen.getByLabelText('음식물 쓰레기 버리기 몇 주마다 (1이면 매주)').props.value).toBe('1');
  await fireEvent.press(every('음식물 쓰레기 버리기').getByRole('radio', { name: '한 번만' }));
  expect(screen.queryByLabelText('음식물 쓰레기 버리기 몇 주마다 (1이면 매주)')).toBeNull();
  expect(chore('음식물 쓰레기 버리기, 오늘 한 번만 · 등록 전')).toBeTruthy();
  await fireEvent.press(button('새로 켠 1개 등록'));
  expect(await screen.findByText('집안일 1개를 등록했어요.')).toBeTruthy();
  expect(jest.mocked(createTask).mock.calls.map(([values]) => values)).toEqual([taskValues('음식물 쓰레기 버리기', '2026-12-23')]);
  expect(setTaskRepeat).not.toHaveBeenCalled();
  expect(registered('음식물 쓰레기 버리기, 등록했어요')).toBeTruthy();
});

test('S23-C the family members chosen get every chore picked; with nobody chosen nothing is sent', async () => {
  jest.mocked(useMemberNames).mockReturnValue(new Map([['other-account-id', '엄마']]));
  await show();
  await pick('화분 물주기', '가계부 정리');
  await fireEvent.press(assignee('나'));
  await fireEvent.press(button('새로 켠 2개 등록'));
  expect(await screen.findByText('담당자를 1명 이상 선택해 주세요.')).toBeTruthy();
  expect(createTask).not.toHaveBeenCalled();

  await fireEvent.press(assignee('엄마'));
  expect(screen.queryByText('담당자를 1명 이상 선택해 주세요.')).toBeNull();
  await fireEvent.press(assignee('나'));
  await fireEvent.press(button('새로 켠 2개 등록'));
  expect(await screen.findByText('집안일 2개를 등록했어요.')).toBeTruthy();
  // The coming Sunday and the month's last day, for both of us.
  expect(jest.mocked(createTask).mock.calls.map(([values]) => values)).toEqual([
    taskValues('화분 물주기', '2026-12-27', ['other-account-id', 'me-account']), taskValues('가계부 정리', '2026-12-31', ['other-account-id', 'me-account']),
  ]);
  // Choosing someone else clears the last result.
  await fireEvent.press(assignee('엄마'));
  expect(screen.queryByText('집안일 2개를 등록했어요.')).toBeNull();
});

test('S23-C one chore failing does not stop the others; pressing again sends only what is left, as the same request', async () => {
  let down = true;
  jest.mocked(createTask).mockImplementation(async (values) => {
    order.push(`create ${values.title}`);
    if (values.title === '화분 물주기' && down) throw offline();
    return receipt(values.title);
  });
  await show();
  await pick('화장실 청소', '화분 물주기', '관리비 내기');
  await fireEvent.press(button('새로 켠 3개 등록'));
  expect(await screen.findByText(`1개를 등록하지 못했어요. ${offlineText} 다시 누르면 남은 것만 보내요.`)).toBeTruthy();
  expect(screen.getByText('집안일 2개를 등록했어요.')).toBeTruthy();
  expect(order).toEqual(['create 화장실 청소', 'repeat o-화장실 청소', 'create 화분 물주기', 'create 관리비 내기', 'repeat o-관리비 내기']);
  // What failed stays picked and says so; the rest is done.
  const failed = chore('화분 물주기, 매주 일 · 등록하지 못했어요');
  expect(failed).toBeEnabled();
  expect(failed.props.accessibilityState).toMatchObject({ checked: true });
  expect(registered('화장실 청소, 등록했어요')).toBeTruthy();
  expect(registered('관리비 내기, 등록했어요')).toBeTruthy();
  // Its days can still be changed: nothing was made yet.
  expect(days('화분 물주기').getByRole('checkbox', { name: '일', checked: true })).toBeEnabled();

  down = false;
  await fireEvent.press(button('새로 켠 1개 등록'));
  expect(await screen.findByText('집안일 1개를 등록했어요.')).toBeTruthy();
  expect(screen.queryByText(/등록하지 못했어요/)).toBeNull();
  expect(order.slice(5)).toEqual(['create 화분 물주기', 'repeat o-화분 물주기']);
  // TSK-002: the same input keeps its request UUID, so a task the server did make is not made twice.
  expect(createIds('화분 물주기')).toEqual(['request-3', 'request-3']);
  expect(jest.mocked(createTask).mock.calls.at(-1)).toEqual(jest.mocked(createTask).mock.calls[1]);
  expect(new Set([...createIds('화장실 청소'), ...createIds('관리비 내기'), ...jest.mocked(setTaskRepeat).mock.calls.map(([, id]) => id), 'request-3']).size).toBe(6);
  expect(registered('화분 물주기, 등록했어요')).toBeTruthy();
});

test('S23-C a task that was made but whose repeat failed is not made a second time: only the repeat is sent again, with the days it was made with', async () => {
  let down = true;
  jest.mocked(setTaskRepeat).mockImplementation(async (input) => {
    order.push(`repeat ${input.occurrenceId}`);
    if (down) throw offline();
    return repeatReceipt(input.occurrenceId);
  });
  await show();
  await pick('빨래 돌리기');
  await fireEvent.press(button('새로 켠 1개 등록'));
  expect(await screen.findByText(`1개를 등록하지 못했어요. ${offlineText} 다시 누르면 남은 것만 보내요.`)).toBeTruthy();
  expect(screen.queryByText(/집안일 \d개를 등록했어요/)).toBeNull();
  expect(screen.queryByRole('button', { name: '집안일 보기' })).toBeNull();
  const half = () => chore('빨래 돌리기, 매주 수·토 · 반복 설정이 남았어요');
  expect(half().props.accessibilityState).toMatchObject({ checked: true });
  // Its first day came from these days, so they stay as they were.
  for (const day of days('빨래 돌리기').getAllByRole('checkbox')) expect(day).toBeDisabled();
  await fireEvent.press(days('빨래 돌리기').getByRole('checkbox', { name: '월' }));
  expect(half()).toBeTruthy();

  // Its task is on the family's list, so the switch asks before it goes off (S24-H); kept, it is still the task already made.
  await fireEvent.press(half());
  await fireEvent.press(button('그대로 둘게요'));
  expect(half().props.accessibilityState).toMatchObject({ checked: true });

  down = false;
  await fireEvent.press(button('새로 켠 1개 등록'));
  expect(await screen.findByText('집안일 1개를 등록했어요.')).toBeTruthy();
  expect(order).toEqual(['create 빨래 돌리기', 'repeat o-빨래 돌리기', 'repeat o-빨래 돌리기']);
  expect(createTask).toHaveBeenCalledTimes(1);
  // Today, a Wednesday, is one of its days.
  expect(dues()).toEqual([['빨래 돌리기', '2026-12-23']]);
  const [first, second] = jest.mocked(setTaskRepeat).mock.calls;
  expect(first).toEqual([{ householdId: 'home', occurrenceId: 'o-빨래 돌리기', expectedVersion: 1, draft: draft({ weekdays: [3, 6] }) }, 'request-2']);
  expect(second).toEqual(first);
  expect(registered('빨래 돌리기, 등록했어요')).toBeTruthy();
  expect(button('집안일 보기')).toBeEnabled();
});

test('S23-C when what already repeats cannot be read every chore stays pickable under a warning, and it can be read again', async () => {
  jest.mocked(listTasks).mockRejectedValueOnce(offline());
  await show();
  expect(await screen.findByText('이미 반복 중인 집안일을 확인하지 못했어요. 같은 일이 두 번 등록될 수 있어요.')).toBeTruthy();
  expect(chore('청소기 돌리기')).toBeEnabled();
  expect(screen.getAllByRole('switch')).toHaveLength(10);
  jest.mocked(listTasks).mockResolvedValueOnce({ rows: [listed('청소기 돌리기')], next: null });
  await fireEvent.press(button('다시 확인'));
  expect(await screen.findByLabelText('청소기 돌리기, 반복 중이에요')).toBeTruthy();
  expect(screen.queryByText(/확인하지 못했어요/)).toBeNull();
  expect(screen.queryByRole('button', { name: '다시 확인' })).toBeNull();
});

test('S23-C what was just registered stays on the screen while what repeats is read again', async () => {
  let arrive: (rows: TaskSummary[]) => void = () => undefined;
  jest.mocked(listTasks)
    .mockRejectedValueOnce(offline())
    .mockImplementationOnce(() => new Promise((resolve) => { arrive = (rows) => resolve({ rows, next: null }); }));
  await show();
  await pick('화분 물주기');
  await fireEvent.press(button('새로 켠 1개 등록'));
  // After a failed read there is no earlier copy to show, so the list waits; the result does not.
  expect(await screen.findByRole('progressbar', { name: '불러오는 중' })).toBeTruthy();
  expect(screen.queryAllByRole('switch')).toHaveLength(0);
  expect(screen.getByText('집안일 1개를 등록했어요.')).toBeTruthy();
  expect(button('집안일 보기')).toBeEnabled();
  await act(async () => { arrive([listed('화분 물주기')]); });
  expect(await screen.findByLabelText('화분 물주기, 등록했어요')).toBeTruthy();
  expect(screen.getByText('집안일 1개를 등록했어요.')).toBeTruthy();
});

test('S23-C a chore that came to repeat meanwhile is no longer this screen\'s to send', async () => {
  // Another member registers 화분 물주기 while it fails here; the names read after 화장실 청소 succeeds have it.
  jest.mocked(listTasks).mockResolvedValueOnce({ rows: [], next: null }).mockResolvedValue({ rows: [listed('화분 물주기')], next: null });
  jest.mocked(createTask).mockImplementation(async (values) => {
    if (values.title === '화분 물주기') throw offline();
    return receipt(values.title);
  });
  await show();
  await pick('화장실 청소', '화분 물주기');
  await fireEvent.press(button('새로 켠 2개 등록'));
  expect(await screen.findByText('집안일 1개를 등록했어요.')).toBeTruthy();
  await screen.findByLabelText('화분 물주기, 반복 중이에요');
  expect(registered('화분 물주기, 반복 중이에요')).toBeTruthy();
  expect(screen.queryByLabelText('화분 물주기 반복')).toBeNull();
  expect(button('새로 할 일을 켜 주세요')).toBeDisabled();
  expect(createIds('화분 물주기')).toHaveLength(1);
});

test('S23-C while it registers the screen is locked and the button counts; a press meanwhile sends nothing more', async () => {
  const release: (() => void)[] = [];
  jest.mocked(createTask).mockImplementation((values) => new Promise((resolve) => {
    order.push(`create ${values.title}`);
    release.push(() => resolve(receipt(values.title)));
  }));
  await show();
  await pick('화장실 청소', '관리비 내기');
  await fireEvent.press(button('새로 켠 2개 등록'));
  const waiting = await screen.findByRole('button', { name: '등록하는 중… (1/2)' });
  expect(waiting).toBeDisabled();
  await fireEvent.press(waiting);
  expect(chore('화장실 청소, 매주 토 · 등록 전')).toBeDisabled();
  expect(chore('청소기 돌리기')).toBeDisabled();
  for (const radio of every('화장실 청소').getAllByRole('radio')) expect(radio).toBeDisabled();
  for (const day of days('화장실 청소').getAllByRole('checkbox')) expect(day).toBeDisabled();
  expect(assignee('나')).toBeDisabled();
  expect(order).toEqual(['create 화장실 청소']);

  await act(async () => { release[0](); });
  expect(await screen.findByRole('button', { name: '등록하는 중… (2/2)' })).toBeDisabled();
  expect(order).toEqual(['create 화장실 청소', 'repeat o-화장실 청소', 'create 관리비 내기']);
  await act(async () => { release[1](); });
  expect(await screen.findByText('집안일 2개를 등록했어요.')).toBeTruthy();
  expect(createTask).toHaveBeenCalledTimes(2);
  expect(setTaskRepeat).toHaveBeenCalledTimes(2);
  expect(chore('청소기 돌리기')).toBeEnabled();
  expect(assignee('나')).toBeEnabled();
});

test('S23-C a screen left open past midnight starts the chores from the new day', async () => {
  // 23:59 in Seoul on Wednesday the 23rd.
  jest.setSystemTime(new Date('2026-12-23T14:59:00Z'));
  expect(householdToday()).toBe('2026-12-23');
  await show();
  await pick('음식물 쓰레기 버리기', '빨래 돌리기', '가계부 정리');
  jest.setSystemTime(new Date('2026-12-23T15:00:30Z'));
  expect(householdToday()).toBe('2026-12-24');
  await fireEvent.press(button('새로 켠 3개 등록'));
  expect(await screen.findByText('집안일 3개를 등록했어요.')).toBeTruthy();
  // Thursday the 24th: Wednesday has passed, so the laundry starts on Saturday.
  expect(dues()).toEqual([['음식물 쓰레기 버리기', '2026-12-24'], ['빨래 돌리기', '2026-12-26'], ['가계부 정리', '2026-12-31']]);
});

test('S23-C while the family cannot be read the chores go to me, whoever was chosen before, and the family can be read again', async () => {
  await show();
  await pick('화분 물주기', '관리비 내기');
  // Nobody is chosen when the app comes back and the family can no longer be read.
  await fireEvent.press(assignee('나'));
  jest.mocked(listHouseholdMembers).mockRejectedValueOnce(offline());
  await returnToApp();
  expect(await screen.findByText(/ 지금은 나에게만 맡길 수 있어요\.$/)).toBeTruthy();
  expect(screen.queryByLabelText('담당자 (새로 켠 일 모두)')).toBeNull();
  await fireEvent.press(button('새로 켠 2개 등록'));
  expect(await screen.findByText('집안일 2개를 등록했어요.')).toBeTruthy();
  expect(jest.mocked(createTask).mock.calls.map(([values]) => values.assignees)).toEqual([['me-account'], ['me-account']]);

  // Read again, the choice made before is back.
  await fireEvent.press(button('가족 목록 다시 불러오기'));
  expect(await screen.findByLabelText('담당자 (새로 켠 일 모두)')).toBeTruthy();
  expect(screen.queryByText(/지금은 나에게만 맡길 수 있어요/)).toBeNull();
  expect(within(screen.getByLabelText('담당자 (새로 켠 일 모두)')).getByRole('checkbox', { name: '나', checked: false })).toBeTruthy();
  await pick('화장실 청소');
  await fireEvent.press(button('새로 켠 1개 등록'));
  expect(await screen.findByText('담당자를 1명 이상 선택해 주세요.')).toBeTruthy();
  expect(createTask).toHaveBeenCalledTimes(2);
});

test('S23-C what needs a date or an item is a shortcut that hands over its entry and registers nothing here', async () => {
  const actions = callbacks();
  await show(actions);
  await screen.findByRole('switch', { name: '청소기 돌리기' });
  for (const entry of starterDeadlines) expect(button(`${entry.title} 만료일 등록`)).toBeEnabled();
  expect(starterConsumables.map((entry) => button(`${entry.name} 소모품 등록, ${entry.cycleValue}개월마다 교체`))).toHaveLength(4);
  await fireEvent.press(button('여권 만료일 등록'));
  expect(actions.onAddDeadline.mock.calls).toEqual([[{ id: 'passport', emoji: '🛂', title: '여권', category: 'DOCUMENT' }]]);
  await fireEvent.press(button('정수기 필터 소모품 등록, 6개월마다 교체'));
  expect(actions.onAddConsumable.mock.calls).toEqual([[{ id: 'water-filter', emoji: '💧', name: '정수기 필터', cycleValue: 6, cycleUnit: 'MONTH' }]]);
  expect(actions.onViewTasks).not.toHaveBeenCalled();
  expect(createTask).not.toHaveBeenCalled();
});

/** A small stand-in for the tasks on the server: what is listed is what stopping and deleting leave. */
const weekly = { rule_id: 'rule', frequency: 'WEEKLY', interval: 2, weekdays: [2, 7], day_of_month: null, starts_on: '2026-12-01', end_date: null, notify_before: 0, active: true, scheduled_date: null };
const serve = (rows: TaskSummary[]) => {
  let left = rows;
  jest.mocked(listTasks).mockImplementation(async ({ filters }) => {
    order.push(`list ${filters.status} ${filters.query}`.trim());
    return { rows: left.filter((row) => row.status === filters.status && row.title.includes(filters.query)), next: null };
  });
  // How often it comes back is gone once it was stopped.
  jest.mocked(getTask).mockImplementation(async (_household, occurrenceId) => ({
    repeat: { ...weekly, active: !!left.find((row) => row.occurrence_id === occurrenceId)?.repeating },
  }) as Task);
  jest.mocked(setTaskRepeat).mockImplementation(async (input) => {
    order.push(`${input.draft.enabled ? 'repeat' : 'stop'} ${input.occurrenceId} v${input.expectedVersion}`);
    left = left.map((row) => (row.occurrence_id === input.occurrenceId ? { ...row, repeating: input.draft.enabled, version: row.version + 1 } : row));
    return repeatReceipt(input.occurrenceId);
  });
  jest.mocked(deleteTask).mockImplementation(async (input) => {
    order.push(`delete ${input.occurrenceId} v${input.expectedVersion}`);
    left = left.filter((row) => row.occurrence_id !== input.occurrenceId);
    return { household_id: 'home', occurrence_id: input.occurrenceId, deleted: true };
  });
  jest.mocked(createTask).mockImplementation(async (values) => {
    order.push(`create ${values.title}`);
    left = [...left, listed(values.title, false)];
    return receipt(values.title);
  });
};
const sent = () => order.filter((line) => !line.startsWith('list'));
const isOn = (name: string) => expect(chore(name).props.accessibilityState).toMatchObject({ checked: true });
const isOff = (name: string) => expect(chore(name).props.accessibilityState).toMatchObject({ checked: false });

test('S24-H turning a registered chore off asks in its place first: the repeat stops, what is left is deleted, and the switch is off', async () => {
  serve([listed('화분 물주기'), listed('청소기 돌리기')]);
  await show();
  await fireEvent.press(await screen.findByRole('switch', { name: '화분 물주기, 반복 중이에요' }));
  const question = /^'화분 물주기'을\(를\) 끌까요\? .*가족 모두의 목록에서 사라져요\. 지난 기록은 남아요\.$/;
  expect(screen.getByText(question)).toBeTruthy();
  // It is on until it is really off. Kept after all, by the button or by the switch: nothing is sent.
  isOn('화분 물주기, 반복 중이에요');
  await fireEvent.press(button('그대로 둘게요'));
  expect(screen.queryByText(question)).toBeNull();
  await fireEvent.press(chore('화분 물주기, 반복 중이에요'));
  await fireEvent.press(chore('화분 물주기, 반복 중이에요'));
  expect(screen.queryByText(question)).toBeNull();
  isOn('화분 물주기, 반복 중이에요');
  expect(sent()).toEqual([]);

  await fireEvent.press(chore('화분 물주기, 반복 중이에요'));
  await fireEvent.press(button('끌게요'));
  expect(await screen.findByText('껐어요.')).toBeTruthy();
  expect(sent()).toEqual(['stop o-화분 물주기 v1', 'delete o-화분 물주기 v2']);
  expect(screen.queryByText(question)).toBeNull();
  // The other chore is as it was.
  expect(registered('청소기 돌리기, 반복 중이에요')).toBeTruthy();
  isOff('화분 물주기');
  expect(button('새로 할 일을 켜 주세요')).toBeDisabled();
});

test('S24-H a chore is off as soon as it is gone, without waiting for the list to be read again', async () => {
  serve([listed('화분 물주기'), listed('청소기 돌리기')]);
  await show();
  await fireEvent.press(await screen.findByRole('switch', { name: '화분 물주기, 반복 중이에요' }));
  const answer = jest.mocked(listTasks).getMockImplementation()!;
  let reads = 0;
  // Only the names of what repeats are read without a search; that reading never comes back here.
  jest.mocked(listTasks).mockImplementation((input) => { if (input.filters.query) return answer(input); reads += 1; return new Promise(() => undefined); });
  await fireEvent.press(button('끌게요'));
  expect(await screen.findByText('껐어요.')).toBeTruthy();
  await waitFor(() => expect(reads).toBeGreaterThan(0));
  isOff('화분 물주기');
  isOn('청소기 돌리기, 반복 중이에요');
});

test('S24-H turned on again a chore has how often it came back before; one whose rhythm could not be read asks', async () => {
  serve([listed('화분 물주기'), listed('청소기 돌리기')]);
  await show();
  await fireEvent.press(await screen.findByRole('switch', { name: '화분 물주기, 반복 중이에요' }));
  await fireEvent.press(button('끌게요'));
  await screen.findByText('껐어요.');
  await fireEvent.press(chore('화분 물주기'));
  expect(screen.queryByText('껐어요.')).toBeNull();
  isOn('화분 물주기, 2주마다 화·일 · 등록 전');
  order = [];
  await fireEvent.press(button('새로 켠 1개 등록'));
  expect(await screen.findByText('집안일 1개를 등록했어요.')).toBeTruthy();
  expect(sent()).toEqual(['create 화분 물주기', 'repeat o-화분 물주기 v1']);
  expect(jest.mocked(setTaskRepeat).mock.calls.at(-1)?.[0].draft).toEqual(draft({ interval: '2', weekdays: [2, 7] }));

  // It is turned off all the same.
  jest.mocked(getTask).mockRejectedValueOnce(offline());
  await fireEvent.press(chore('청소기 돌리기, 반복 중이에요'));
  await fireEvent.press(button('끌게요'));
  expect(await screen.findByText('껐어요.')).toBeTruthy();
  await fireEvent.press(chore('청소기 돌리기'));
  expect(every('청소기 돌리기').getAllByRole('radio', { checked: false })).toHaveLength(4);
});

test('S24-H what was just registered can be turned off too, once or repeating, and registering it again is a new request', async () => {
  serve([]);
  await show();
  await pick('화분 물주기', '음식물 쓰레기 버리기');
  await fireEvent.press(every('음식물 쓰레기 버리기').getByRole('radio', { name: '한 번만' }));
  await fireEvent.press(button('새로 켠 2개 등록'));
  expect(await screen.findByText('집안일 2개를 등록했어요.')).toBeTruthy();
  order = [];
  // Done just once, it does not repeat: there is only the task to delete.
  await fireEvent.press(chore('음식물 쓰레기 버리기, 등록했어요'));
  expect(screen.queryByText('집안일 2개를 등록했어요.')).toBeNull();
  await fireEvent.press(button('끌게요'));
  expect(await screen.findByText('껐어요.')).toBeTruthy();
  expect(sent()).toEqual(['delete o-음식물 쓰레기 버리기 v1']);
  // Chosen here, how often is known without asking the server.
  jest.mocked(getTask).mockRejectedValueOnce(offline());
  await fireEvent.press(chore('화분 물주기, 등록했어요'));
  await fireEvent.press(button('끌게요'));
  await screen.findByRole('switch', { name: '화분 물주기' });
  expect(sent().slice(1)).toEqual(['stop o-화분 물주기 v2', 'delete o-화분 물주기 v3']);

  // The same choices as the first time, so only turning it off makes it another request.
  expect(button('새로 할 일을 켜 주세요')).toBeDisabled();
  await fireEvent.press(chore('화분 물주기'));
  isOn('화분 물주기, 매주 일 · 등록 전');
  order = [];
  await fireEvent.press(button('새로 켠 1개 등록'));
  expect(await screen.findByText('집안일 1개를 등록했어요.')).toBeTruthy();
  expect(sent()).toEqual(['create 화분 물주기', 'repeat o-화분 물주기 v1']);
  expect(createIds('화분 물주기')).toHaveLength(2);
  expect(new Set(createIds('화분 물주기')).size).toBe(2);
});

test('S24-H a chore whose turning off failed half way stays on, says so in its place, and goes on from there', async () => {
  serve([listed('화분 물주기')]);
  await show();
  jest.mocked(deleteTask).mockRejectedValueOnce(offline());
  await fireEvent.press(await screen.findByRole('switch', { name: '화분 물주기, 반복 중이에요' }));
  await fireEvent.press(button('끌게요'));
  expect(await screen.findByText(`${offlineText} 다시 끄면 남은 것만 지워요.`)).toBeTruthy();
  // It no longer repeats, but its task is still there.
  expect(registered('화분 물주기, 아직 다 꺼지지 않았어요')).toBeTruthy();
  expect(sent()).toEqual(['stop o-화분 물주기 v1']);

  await fireEvent.press(chore('화분 물주기, 아직 다 꺼지지 않았어요'));
  await fireEvent.press(button('끌게요'));
  expect(await screen.findByText('껐어요.')).toBeTruthy();
  expect(sent()).toEqual(['stop o-화분 물주기 v1', 'delete o-화분 물주기 v2']);
  isOff('화분 물주기');
  // Read before the first of the two, how often it came back is still known.
  await fireEvent.press(chore('화분 물주기'));
  isOn('화분 물주기, 2주마다 화·일 · 등록 전');
});

test('S24-H a chore that was made but whose repeat failed is on the list already, so turning it off deletes it too', async () => {
  serve([]);
  await show();
  await pick('화분 물주기');
  jest.mocked(setTaskRepeat).mockRejectedValueOnce(offline());
  await fireEvent.press(button('새로 켠 1개 등록'));
  await fireEvent.press(await screen.findByRole('switch', { name: '화분 물주기, 매주 일 · 반복 설정이 남았어요' }));
  // Asked first, and nothing is sent until it is answered.
  isOn('화분 물주기, 매주 일 · 반복 설정이 남았어요');
  expect(sent()).toEqual(['create 화분 물주기']);
  await fireEvent.press(button('끌게요'));
  expect(await screen.findByText('껐어요.')).toBeTruthy();
  expect(sent()).toEqual(['create 화분 물주기', 'delete o-화분 물주기 v1']);
  isOff('화분 물주기');
  expect(button('새로 할 일을 켜 주세요')).toBeDisabled();
});

test('S24-H while a chore is being turned off nothing else can be pressed', async () => {
  serve([listed('화분 물주기'), listed('청소기 돌리기')]);
  let release: () => void = () => undefined;
  jest.mocked(setTaskRepeat).mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve(repeatReceipt('o-화분 물주기')); }));
  await show();
  await fireEvent.press(await screen.findByRole('switch', { name: '화분 물주기, 반복 중이에요' }));
  await fireEvent.press(button('끌게요'));
  expect(await screen.findByRole('button', { name: '끄는 중…' })).toBeDisabled();
  expect(button('그대로 둘게요')).toBeDisabled();
  for (const name of ['화분 물주기, 반복 중이에요', '청소기 돌리기, 반복 중이에요', '화장실 청소']) expect(chore(name)).toBeDisabled();
  await act(async () => { release(); });
  expect(await screen.findByText('껐어요.')).toBeTruthy();
  expect(chore('청소기 돌리기, 반복 중이에요')).toBeEnabled();
});
