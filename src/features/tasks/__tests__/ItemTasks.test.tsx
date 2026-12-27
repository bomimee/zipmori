import type { PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useMemberNames } from '@/features/household/MemberNames';
import { addDays, householdToday } from '@/shared/dates';
import { ItemTasks } from '../ItemTasks';
import { fillTaskOccurrences } from '../repeat';
import { listItemTasks, type ItemTask } from '../tasks';

// ITM003_LinkedTasks (QA-02). Real components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('../tasks', () => ({ ...jest.requireActual('../tasks'), listItemTasks: jest.fn() }));
jest.mock('../repeat', () => ({ ...jest.requireActual('../repeat'), fillTaskOccurrences: jest.fn() }));
jest.mock('@/features/household/MemberNames', () => ({ ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: jest.fn() }));

const today = householdToday();
const row = (id: string, title: string, extra: Partial<ItemTask> = {}): ItemTask => ({
  occurrence_id: `occ-${id}`, task_id: `task-${id}`, title, status: 'READY', due_date: today, due_time: null, overdue: false,
  assignees: ['me-account'], repeating: false, completed_at: null, total_count: 3, ...extra,
});
function Safe({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
    {children}
  </SafeAreaProvider>;
}
const show = async (signal = 0) => {
  const on = { onOpen: jest.fn(), onAdd: jest.fn() };
  const view = await render(<ItemTasks householdId="home" itemId="purifier" signal={signal} {...on} />, { wrapper: Safe });
  return { on, view };
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.mocked(useMemberNames).mockReturnValue(new Map([['partner-account', '엄마']]));
  jest.mocked(fillTaskOccurrences).mockResolvedValue({ household_id: 'home', through: today, generated: 0 });
});

test('ITM003_LinkedTasks lists the open tasks first with status, due and assignees, and opens one', async () => {
  jest.mocked(listItemTasks).mockResolvedValue([
    row('a', '필터 청소', { overdue: true, due_date: addDays(today, -1), assignees: ['me-account', 'partner-account'] }),
    row('b', '필터 먼지 털기', { due_time: '09:30:00', assignees: ['partner-account'], repeating: true }),
    row('c', '설명서 정리', { status: 'DONE', due_date: null, completed_at: '2026-12-10T01:00:00Z' }),
  ]);
  const { on } = await show();
  expect(await screen.findByRole('button', { name: /필터 청소/ })).toBeTruthy();
  expect(fillTaskOccurrences).toHaveBeenCalledWith('home');
  expect(listItemTasks).toHaveBeenCalledWith('home', 'purifier');
  expect(screen.getByRole('header', { name: '연관 할 일' })).toBeTruthy();
  expect(screen.getByText('예정 · 기한 지남 · 어제 · 나 외 1명')).toBeTruthy();
  expect(screen.getByText('예정 · 오늘 09:30 · 엄마 · 반복')).toBeTruthy();
  expect(screen.getByText('완료 · 기한 없음 · 나')).toBeTruthy();
  expect(screen.queryByText(/개만 보여요/)).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: /필터 먼지 털기/ }));
  expect(on.onOpen).toHaveBeenCalledWith('occ-b');
  await fireEvent.press(screen.getByRole('button', { name: '이 물건 관련 할 일 추가' }));
  expect(on.onAdd).toHaveBeenCalled();
});

test('ITM003_LinkedTasks: none yet', async () => {
  jest.mocked(listItemTasks).mockResolvedValue([]);
  await show();
  expect(await screen.findByText('연결된 할 일이 없어요.')).toBeTruthy();
  // S22-G-B: a picture beside it, hidden from screen readers.
  expect(screen.getByText('✏️', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.queryByText('✏️')).toBeNull();
  expect(screen.getByRole('button', { name: '이 물건 관련 할 일 추가' })).toBeTruthy();
});

test('ITM003_LinkedTasks: more than shown, and a failed fill still lists', async () => {
  jest.mocked(fillTaskOccurrences).mockRejectedValue(new Error('offline'));
  jest.mocked(listItemTasks).mockResolvedValue([row('a', '필터 청소', { total_count: 23 }), row('b', '전원 확인', { total_count: 23 })]);
  await show();
  expect(await screen.findByText('가까운 2개만 보여요. 나머지 21개는 할 일 탭에서 찾아 주세요.')).toBeTruthy();
  expect(screen.getByRole('button', { name: /전원 확인/ })).toBeTruthy();
});

test('ITM003_LinkedTasks: a failed read names the item and can be retried', async () => {
  let fail = true;
  jest.mocked(listItemTasks).mockImplementation(async () => {
    if (fail) throw { code: 'PT404', message: 'NOT_FOUND' };
    return [row('a', '필터 청소')];
  });
  await show();
  expect((await screen.findByRole('alert')).props.children).toBe('물건을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.');
  fail = false;
  await fireEvent.press(screen.getByRole('button', { name: '할 일 다시 불러오기' }));
  expect(await screen.findByRole('button', { name: /필터 청소/ })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('ITM003_LinkedTasks reads again when the detail is refreshed', async () => {
  let status: ItemTask['status'] = 'READY';
  jest.mocked(listItemTasks).mockImplementation(async () => [row('a', '필터 청소', { status })]);
  const { view, on } = await show(0);
  expect(await screen.findByText('예정 · 오늘 · 나')).toBeTruthy();
  status = 'DONE';
  await view.rerender(<ItemTasks householdId="home" itemId="purifier" signal={1} {...on} />);
  expect(await screen.findByText('완료 · 오늘 · 나')).toBeTruthy();
});
