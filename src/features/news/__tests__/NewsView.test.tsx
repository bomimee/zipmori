import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NewsView } from '../NewsView';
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
const thisWeek: FamilyWeek = {
  from: '2026-12-21', to: '2026-12-27', tasks_done: 8, top_tasks: [{ title: '설거지', count: 3 }, { title: '빨래', count: 2 }, { title: '분리수거', count: 1 }],
  replaced: 1, renewed: 0, bought: 2, items_added: 1, thanks: 3, wishes: ['피자', '치킨 파티'], stickers: ['frame', 'lamp', 'sofa'],
};
const lastWeek: FamilyWeek = { ...quiet('2026-12-14', '2026-12-20'), tasks_done: 2, top_tasks: [{ title: '설거지', count: 2 }], renewed: 1 };
const news = (current: FamilyWeek, previous: FamilyWeek): FamilyNews => ({ today: '2026-12-24', thisWeek: current, lastWeek: previous });
const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const show = (element: ReactElement) => render(wrap(element));
const hidden = { includeHiddenElements: true };
/** The card under a heading. */
const card = (name: string) => within(screen.getByRole('header', { name }).parent!);
/**
 * The lines of a card's list, as they are read. The list itself is not one element for a screen reader, so that each
 * line is: its sentence, read once, with the emoji beside it left to the eye.
 */
const lines = (name: string) => card(name).getByLabelText(`${name} 소식`).children.map((line) => {
  if (typeof line === 'string') return line;
  expect(line.props.accessible).toBe(true);
  return line.props.accessibilityLabel;
});
/** The emoji beside each line of a card's list, in order. */
const marks = (name: string) => card(name).getByLabelText(`${name} 소식`).children
  .map((line) => (typeof line === 'string' ? line : within(line).getAllByText(/./, hidden)[0].props.children));
/** The pictures shown with a week's new stickers; each is hidden from screen readers. */
const pictures = (from: string) => screen.getByTestId(`news-stickers-${from}`).children
  .filter((picture) => typeof picture !== 'string' && picture.props['aria-hidden'] === true).length;

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
});
afterEach(() => { jest.restoreAllMocks(); });

test('S23-J this week and last week are told as one family: each kind of work on its line, the thanks, wishes and stickers, the tasks done often', async () => {
  const first = deferred<FamilyNews>();
  jest.mocked(getFamilyNews).mockReturnValueOnce(first.promise);
  await show(<NewsView householdId="home" />);
  expect(screen.getByText('가족 소식을 불러오고 있어요.')).toBeTruthy();
  expect(getFamilyNews).toHaveBeenCalledWith('home');
  await act(async () => { first.resolve(news(thisWeek, lastWeek)); });

  const headers = screen.getAllByRole('header').map((header) => header.props.children);
  expect(headers).toEqual(['이번 주', '지난주']);
  expect(card('이번 주').getByText('12월 21일 ~ 12월 27일')).toBeTruthy();
  // 8 tasks, 1 consumable, 2 bought, 1 thing added; thanks are not work.
  expect(card('이번 주').getByText('함께 한 일 12개')).toBeTruthy();
  expect(lines('이번 주')).toEqual([
    '할 일 8개를 끝냈어요', '소모품 1개를 교체했어요', '살 것 2개를 샀어요', '물건 1개를 등록했어요',
    '고마워요를 3번 전했어요', '소원을 이뤘어요: 피자, 치킨 파티', '새 스티커를 모았어요: 액자, 스탠드, 소파',
  ]);
  // Each line is read as its sentence; the emoji beside it is for the eye.
  expect(screen.getByLabelText('할 일 8개를 끝냈어요')).toBeTruthy();
  expect(screen.queryByText('✅')).toBeNull();
  expect(marks('이번 주')).toEqual(['✅', '🧻', '🛒', '📦', '💛', '🎁', '✨']);
  expect(pictures('2026-12-21')).toBe(3);
  // A task done once is not "often".
  expect(card('이번 주').getByText('자주 한 일: 설거지 3번 · 빨래 2번')).toBeTruthy();

  expect(card('지난주').getByText('12월 14일 ~ 12월 20일')).toBeTruthy();
  expect(card('지난주').getByText('함께 한 일 3개')).toBeTruthy();
  expect(lines('지난주')).toEqual(['할 일 2개를 끝냈어요', '만료일 1개를 갱신했어요']);
  expect(marks('지난주')).toEqual(['✅', '⏰']);
  expect(card('지난주').getByText('자주 한 일: 설거지 2번')).toBeTruthy();
  expect(screen.queryByTestId('news-stickers-2026-12-14')).toBeNull();
  expect(screen.getByText('누가 몇 개 했는지는 세지 않아요. 가족 모두가 볼 수 있는 일만 세서 누구에게나 같은 소식이 보여요.')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a week with nothing to tell says so; a week of thanks alone has no work to count', async () => {
  jest.mocked(getFamilyNews).mockResolvedValueOnce(news(quiet('2026-12-21', '2026-12-27'), quiet('2026-12-14', '2026-12-20')));
  const view = await show(<NewsView householdId="home" />);
  expect(await screen.findByText('이번 주에 함께 한 일이 아직 없어요. 할 일을 끝내거나 고마워요를 전하면 여기에 모여요.')).toBeTruthy();
  expect(screen.getByText('지난주에는 함께 한 일이 없었어요.')).toBeTruthy();
  expect(screen.getAllByText('🌱', hidden)).toHaveLength(2);
  expect(card('이번 주').getByText('12월 21일 ~ 12월 27일')).toBeTruthy();
  expect(screen.queryByLabelText(/소식$/)).toBeNull();
  expect(screen.queryByText(/^함께 한 일/)).toBeNull();
  expect(screen.queryByText(/^자주 한 일/)).toBeNull();

  jest.mocked(getFamilyNews).mockResolvedValueOnce(news({ ...quiet('2026-12-21', '2026-12-27'), thanks: 1 },
    { ...quiet('2026-12-14', '2026-12-20'), stickers: ['tree'], top_tasks: [{ title: '빨래', count: 1 }] }));
  await view.rerender(wrap(<NewsView householdId="home" refreshSignal={1} />));
  expect(await screen.findByLabelText('고마워요를 1번 전했어요')).toBeTruthy();
  expect(lines('이번 주')).toEqual(['고마워요를 1번 전했어요']);
  expect(lines('지난주')).toEqual(['새 스티커를 모았어요: 트리']);
  expect(pictures('2026-12-14')).toBe(1);
  expect(screen.queryByText(/^함께 한 일/)).toBeNull();
  expect(screen.queryByText(/^자주 한 일/)).toBeNull();
  expect(screen.queryByText('🌱', hidden)).toBeNull();
  expect(getFamilyNews).toHaveBeenCalledTimes(2);
});

test('a failed read says why and is read again on request; shown again the news is read again and the last copy stays meanwhile', async () => {
  jest.mocked(getFamilyNews).mockRejectedValueOnce({ code: 'PGRST202', message: 'Could not find the function public.get_family_news' });
  const view = await show(<NewsView householdId="home" />);
  expect((await screen.findByRole('alert')).props.children).toBe('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(screen.queryByRole('header')).toBeNull();

  jest.mocked(getFamilyNews).mockResolvedValueOnce(news(thisWeek, lastWeek));
  await fireEvent.press(screen.getByRole('button', { name: '가족 소식 다시 불러오기' }));
  expect(await screen.findByText('함께 한 일 12개')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: '가족 소식 다시 불러오기' })).toBeNull();

  const again = deferred<FamilyNews>();
  jest.mocked(getFamilyNews).mockReturnValueOnce(again.promise);
  await view.rerender(wrap(<NewsView householdId="home" refreshSignal={1} />));
  expect(getFamilyNews).toHaveBeenCalledTimes(3);
  expect(screen.getByText('함께 한 일 12개')).toBeTruthy();
  expect(screen.queryByText('가족 소식을 불러오고 있어요.')).toBeNull();
  await act(async () => { again.resolve(news({ ...thisWeek, tasks_done: 9 }, lastWeek)); });
  await waitFor(() => expect(screen.getByText('함께 한 일 13개')).toBeTruthy());

  jest.mocked(getFamilyNews).mockRejectedValueOnce({ code: '42501', message: 'NOT_MEMBER' });
  await view.rerender(wrap(<NewsView householdId="home" refreshSignal={2} />));
  expect((await screen.findByRole('alert')).props.children).toBe('이 가족 공간의 소식을 볼 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  expect(screen.queryByText('함께 한 일 13개')).toBeNull();
});
