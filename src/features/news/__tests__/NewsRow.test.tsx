import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NewsRow } from '../NewsRow';
import { getFamilyNews, type FamilyNews, type FamilyWeek } from '../news';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('../news', () => ({ ...jest.requireActual('../news'), getFamilyNews: jest.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}
const quiet = (from: string, to: string): FamilyWeek => ({
  from, to, tasks_done: 0, top_tasks: [], replaced: 0, renewed: 0, bought: 0, items_added: 0, thanks: 0, wishes: [], stickers: [],
});
const news = (current: Partial<FamilyWeek>, previous: Partial<FamilyWeek> = {}): FamilyNews => ({
  today: '2026-12-24', thisWeek: { ...quiet('2026-12-21', '2026-12-27'), ...current }, lastWeek: { ...quiet('2026-12-14', '2026-12-20'), ...previous },
});
const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const show = (element: ReactElement) => render(wrap(element));
const rows = () => screen.queryAllByRole('button').map((row) => row.props.accessibilityLabel);
const hidden = { includeHiddenElements: true };
const nothing = () => {
  expect(rows()).toEqual([]);
  expect(screen.queryByText('📰', hidden)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
});
afterEach(() => { jest.restoreAllMocks(); });

test('S23-J on home: the row tells this week, or last week while this one has nothing yet, and opens the news', async () => {
  jest.mocked(getFamilyNews)
    .mockResolvedValueOnce(news({ tasks_done: 5, bought: 2, thanks: 3 }, { tasks_done: 9 }))
    .mockResolvedValueOnce(news({}, { tasks_done: 9, replaced: 1, wishes: ['피자'] }))
    .mockResolvedValueOnce(news({}, {}));
  const onOpen = jest.fn();
  const view = await show(<NewsRow householdId="home" onOpen={onOpen} />);
  const row = await screen.findByRole('button', { name: '주간 가족 소식, 이번 주 함께 한 일 7개 · 고마워요 3번' });
  expect(getFamilyNews).toHaveBeenCalledWith('home');
  expect(rows()).toHaveLength(1);
  expect(screen.queryByText('📰')).toBeNull();
  expect(screen.getByText('📰', hidden)).toBeTruthy();
  await fireEvent.press(row);
  expect(onOpen).toHaveBeenCalledTimes(1);

  // Shown again it is read again: a Monday morning, with last week to tell.
  await view.rerender(wrap(<NewsRow householdId="home" refreshSignal={1} onOpen={onOpen} />));
  expect(await screen.findByRole('button', { name: '주간 가족 소식, 지난주 함께 한 일 10개 · 소원 1개 이룸' })).toBeTruthy();
  // Nothing in either week: the row still leads to the news, saying what it is.
  await view.rerender(wrap(<NewsRow householdId="home" refreshSignal={2} onOpen={onOpen} />));
  await fireEvent.press(await screen.findByRole('button', { name: '주간 가족 소식, 한 주 동안 가족이 함께 한 일을 모아 보여요' }));
  expect(onOpen).toHaveBeenCalledTimes(2);
  expect(getFamilyNews).toHaveBeenCalledTimes(3);
  expect(rows()).toHaveLength(1);
});

test('the row is not there while it loads or when the news cannot be read, and comes when it can', async () => {
  const first = deferred<FamilyNews>();
  jest.mocked(getFamilyNews).mockReturnValueOnce(first.promise);
  const view = await show(<NewsRow householdId="home" onOpen={jest.fn()} />);
  nothing();
  // The server does not have the feature yet: nothing is shown, not even an error.
  await act(async () => { first.reject({ code: 'PGRST202', message: 'Could not find the function public.get_family_news' }); });
  nothing();

  jest.mocked(getFamilyNews).mockResolvedValueOnce(news({ thanks: 2 }));
  await view.rerender(wrap(<NewsRow householdId="home" refreshSignal={1} onOpen={jest.fn()} />));
  expect(await screen.findByRole('button', { name: '주간 가족 소식, 이번 주 고마워요 2번' })).toBeTruthy();

  // A later read that fails takes it away again rather than leaving an old number.
  jest.mocked(getFamilyNews).mockRejectedValueOnce(new TypeError('Network request failed'));
  await view.rerender(wrap(<NewsRow householdId="home" refreshSignal={2} onOpen={jest.fn()} />));
  await waitFor(() => expect(rows()).toEqual([]));
  nothing();
  expect(getFamilyNews).toHaveBeenCalledTimes(3);
});
