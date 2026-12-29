import { AppState } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useMemberNames } from '@/features/household/MemberNames';
import { getStickerBook, parseStickerBook } from '@/features/stickers/stickers';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import { TaskHistory } from '../TaskHistory';
import { fillTaskOccurrences } from '../repeat';
import { changeTaskStatus, createTaskRequestId, listTaskHistory, type TaskHistoryRow } from '../tasks';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me' } }, loading: false }) }));
jest.mock('../tasks', () => ({
  ...jest.requireActual('../tasks'), listTaskHistory: jest.fn(), changeTaskStatus: jest.fn(), createTaskRequestId: jest.fn(),
}));
jest.mock('../repeat', () => ({ ...jest.requireActual('../repeat'), fillTaskOccurrences: jest.fn() }));
jest.mock('@/features/household/MemberNames', () => ({ ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: jest.fn() }));
jest.mock('@/features/stickers/stickers', () => ({ ...jest.requireActual('@/features/stickers/stickers'), getStickerBook: jest.fn() }));

const today = householdToday();
const yesterday = addDays(today, -1);
const row = (id: string, title: string, extra: Partial<TaskHistoryRow> = {}): TaskHistoryRow => ({
  occurrence_id: id, task_id: `t-${id}`, title, picture: null, status: 'DONE', day: today, ended_at: '2026-12-11T10:10:00Z', ended_by: 'me', next_due_date: null, ...extra,
});
const skipped = (id: string, title: string, extra: Partial<TaskHistoryRow> = {}) => row(id, title, { status: 'SKIPPED', ended_by: null, day: yesterday, ...extra });
const listed = (rows: TaskHistoryRow[]) => jest.mocked(listTaskHistory).mockImplementation(async ({ kind }) => ({
  rows: rows.filter((entry) => kind === 'ALL' || entry.status === kind), next: null,
}));
const onOpen = jest.fn();
const element = (signal = 0) => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
  <TaskHistory householdId="home" refreshSignal={signal} onOpen={onOpen} />
</SafeAreaProvider>;
const hidden = { includeHiddenElements: true };

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let request = 0;
  jest.mocked(createTaskRequestId).mockImplementation(() => `request-${++request}`);
  jest.mocked(useMemberNames).mockReturnValue(new Map([['mom', '엄마']]));
  jest.mocked(fillTaskOccurrences).mockResolvedValue({ household_id: 'home', through: '2027-03-11', generated: 0 });
  jest.mocked(getStickerBook).mockResolvedValue(parseStickerBook({ hearts: 7, today: 3, daily_limit: 10, stickers: [] }));
});
afterEach(() => { jest.restoreAllMocks(); });

test('S24-F what is behind the family stands under its day, the latest first: ✓ for done, a broken circle for passed over', async () => {
  listed([row('a', '설거지'), row('b', '빨래', { ended_by: 'mom', ended_at: '2026-12-11T05:40:00Z', picture: 'LAUNDRY' }), skipped('c', '화장실 청소', { next_due_date: today }), skipped('d', '창문 닦기', { ended_by: 'mom' })]);
  await render(element());
  expect((await screen.findAllByRole('header')).map((header) => header.props.children)).toEqual(['오늘', '어제']);
  const names = screen.getAllByRole('button').map((button) => button.props.accessibilityLabel);
  expect(names).toEqual([
    '설거지, 오후 7시 10분 · 나', '빨래, 오후 2시 40분 · 엄마',
    '화장실 청소, 넘어갔어요 · 다음은 오늘', '화장실 청소 사실 했어요', '창문 닦기, 넘겼어요 · 엄마', '창문 닦기 사실 했어요',
  ]);
  const marks = (name: string) => ['task-done', 'task-skipped', 'assignee-faces', 'task-picture'].filter((id) => within(screen.getByRole('button', { name })).queryByTestId(id, hidden));
  expect(marks('설거지, 오후 7시 10분 · 나')).toEqual(['task-done', 'assignee-faces']);
  expect(marks('빨래, 오후 2시 40분 · 엄마')).toEqual(['task-done', 'assignee-faces', 'task-picture']);
  // Passed over by itself: nobody's face.
  expect(marks('화장실 청소, 넘어갔어요 · 다음은 오늘')).toEqual(['task-skipped']);
  // Passed over by somebody: the words say who, since the row is narrow beside its button.
  expect(marks('창문 닦기, 넘겼어요 · 엄마')).toEqual(['task-skipped']);
  // The turns whose next one came are passed over before the history is read.
  expect(jest.mocked(fillTaskOccurrences).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(listTaskHistory).mock.invocationCallOrder[0]);
  expect(screen.getByText('반복하는 집안일은 다음 차례가 오면 저절로 넘어가요. 저절로 완료되는 일은 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '창문 닦기, 넘겼어요 · 엄마' }));
  expect(onOpen).toHaveBeenCalledWith('d');
});

test('S24-F 한 일 and 넘어간 일 show only theirs, an empty one says which, and the next page goes on from the last row', async () => {
  jest.mocked(listTaskHistory).mockImplementation(async ({ kind, after }) => {
    if (kind === 'SKIPPED') return { rows: [], next: null };
    return after ? { rows: [row('b', '빨래', { day: '2025-12-24' })], next: null } : { rows: [row('a', '설거지')], next: { day: today, at: '2026-12-11T10:10:00Z', id: 'a' } };
  });
  // Listed even when the turns could not be filled.
  jest.mocked(fillTaskOccurrences).mockRejectedValue(new Error('offline'));
  await render(element());
  expect(within(await screen.findByLabelText('기록 구분')).getAllByRole('radio').map((choice) => choice.props.accessibilityLabel)).toEqual(['모두', '한 일', '넘어간 일']);
  await fireEvent.press(await screen.findByRole('button', { name: '더 보기' }));
  expect(await screen.findByRole('header', { name: formatDay('2025-12-24', today) })).toBeTruthy();
  expect(jest.mocked(listTaskHistory).mock.calls.map(([input]) => input)).toEqual([
    { householdId: 'home', kind: 'ALL', after: null }, { householdId: 'home', kind: 'ALL', after: { day: today, at: '2026-12-11T10:10:00Z', id: 'a' } },
  ]);
  expect(fillTaskOccurrences).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('radio', { name: '넘어간 일' }));
  expect(await screen.findByText('넘어간 집안일이 없어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '한 일' }));
  expect(await screen.findByRole('button', { name: /^설거지, / })).toBeTruthy();
  expect(screen.queryByText(/저절로 넘어가요/)).toBeNull();
});

test('S24-F 사실 했어요 puts a passed-over chore right in its place, once, with its hearts; read again it is a done one', async () => {
  let rows = [skipped('c', '화장실 청소'), skipped('d', '창문 닦기')];
  jest.mocked(listTaskHistory).mockImplementation(async () => ({ rows, next: null }));
  let finish: (value: never) => void = () => undefined;
  jest.mocked(changeTaskStatus).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const view = await render(element());
  const right = await screen.findByRole('button', { name: '화장실 청소 사실 했어요' });
  await fireEvent.press(right);
  await fireEvent.press(right);
  expect(screen.getByRole('button', { name: '창문 닦기 사실 했어요' })).toBeDisabled();
  finish({ status: 'DONE', version: 3 } as never);
  expect(await screen.findByText("'화장실 청소'을(를) 한 일로 바꿨어요. 가족 하트 +1 (오늘 3/10).")).toBeTruthy();
  expect(jest.mocked(changeTaskStatus).mock.calls).toEqual([[{ householdId: 'home', occurrenceId: 'c', action: 'COMPLETE' }, 'request-1']]);
  expect(screen.getAllByTestId('task-done', hidden)).toHaveLength(1);
  expect(screen.queryByRole('button', { name: /^화장실 청소/ })).toBeNull();
  expect(listTaskHistory).toHaveBeenCalledTimes(1);
  rows = [row('c', '화장실 청소'), rows[1]];
  await view.rerender(element(1));
  expect(await screen.findByRole('button', { name: '화장실 청소, 오후 7시 10분 · 나' })).toBeTruthy();
  expect(screen.queryByText(/한 일로 바꿨어요/)).toBeNull();
});

test('S24-F a chore with steps left says so in its place; one somebody else answered for is told and read again; a failure can be sent again as the same request', async () => {
  listed([skipped('c', '대청소'), skipped('d', '창문 닦기')]);
  jest.mocked(changeTaskStatus).mockRejectedValueOnce({ code: 'PT409', message: 'STEPS_REMAINING' }).mockRejectedValueOnce(new Error('Network request failed'))
    .mockRejectedValueOnce({ code: 'PT409', message: 'ALREADY_DONE' });
  await render(element());
  await fireEvent.press(await screen.findByRole('button', { name: '대청소 사실 했어요' }));
  expect(await screen.findByText('아직 끝나지 않은 단계가 있어요. 단계를 모두 끝낸 뒤 집안일을 완료해 주세요.')).toBeTruthy();
  expect(listTaskHistory).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: '창문 닦기 사실 했어요' }));
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  await fireEvent.press(screen.getByRole('button', { name: '창문 닦기 사실 했어요' }));
  expect(await screen.findByText('이미 완료된 집안일이에요. 최신 상태를 확인해 주세요.')).toBeTruthy();
  await waitFor(() => expect(listTaskHistory).toHaveBeenCalledTimes(2));
  expect(jest.mocked(changeTaskStatus).mock.calls.map(([, request]) => request)).toEqual(['request-1', 'request-2', 'request-2']);
});

test('S24-F on a server before migration 46 the history says when it comes, and is read again on asking', async () => {
  jest.mocked(listTaskHistory).mockRejectedValueOnce({ code: 'PGRST202', message: 'Could not find the function' });
  await render(element());
  expect(await screen.findByText("'지난 기록'은 서버 업데이트 뒤에 볼 수 있어요. '할 것'은 그대로 쓸 수 있어요.")).toBeTruthy();
  listed([]);
  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(await screen.findByText('아직 지난 집안일이 없어요.')).toBeTruthy();
});
