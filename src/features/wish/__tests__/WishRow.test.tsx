import type { ReactElement } from 'react';
import { AppState, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WishRow } from '../WishRow';
import { getFamilyWish, type FamilyWish, type WishBoard } from '../wish';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('../wish', () => ({ ...jest.requireActual('../wish'), getFamilyWish: jest.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}
const wish = (extra: Partial<FamilyWish> = {}): FamilyWish => ({
  id: 'w1', title: '치킨 파티', hearts_needed: 100, hearts: 37, created_by: 'dad-account', created_at: '2026-12-20T03:00:00Z', version: 3, ...extra,
});
const board = (open: FamilyWish | null): WishBoard => ({ daily_limit: 10, wish: open, granted: [] });
const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const show = (element: ReactElement) => render(wrap(element));
const rows = () => screen.queryAllByRole('button').map((row) => row.props.accessibilityLabel);
const hidden = { includeHiddenElements: true };
const nothing = () => {
  expect(rows()).toEqual([]);
  expect(screen.queryByText('🎁', hidden)).toBeNull();
  expect(screen.queryByTestId('wish-row-bar', hidden)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
};

type Host = ReturnType<typeof screen.getByTestId>;
const indicator = (node: Host): Host | null => {
  if (node.props.role === 'presentation') return node;
  for (const child of node.children) {
    const found = typeof child === 'string' ? null : indicator(child);
    if (found) return found;
  }
  return null;
};
// The bar is for the eye only. Its filled part is the indicator's width, 1% at nothing and 100% when full. Under jest
// the animated style holds it, as the width or as the spring that ends there. It is read from a bar that has just come:
// the jest clock does not carry a spring from one value to the next.
function bar() {
  const filled = indicator(screen.getByTestId('wish-row-bar', hidden));
  const { width } = filled?.props.jestAnimatedStyle?.value ?? StyleSheet.flatten(filled?.props.style);
  const percent = width !== null && typeof width === 'object' ? Number(width.toValue) : Number.parseFloat(String(width));
  return Math.round((percent - 1) / 0.99);
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
});
afterEach(() => { jest.restoreAllMocks(); });

test('S23-E on home: the row says the wish and how far along it is, and opens the wish', async () => {
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(wish())).mockResolvedValueOnce(board(wish({ hearts: 140 })));
  const onOpen = jest.fn();
  const view = await show(<WishRow householdId="home" onOpen={onOpen} />);
  const row = await screen.findByRole('button', { name: '소원: 치킨 파티, 하트 37/100 · 63개 남았어요' });
  expect(getFamilyWish).toHaveBeenCalledWith('home');
  expect(rows()).toHaveLength(1);
  expect(bar()).toBe(37);
  // The bar repeats the row for the eye: a screen reader is not told twice.
  expect(screen.queryByTestId('wish-row-bar')).toBeNull();
  expect(screen.getByTestId('wish-row-bar', hidden).props['aria-hidden']).toBe(true);
  expect(screen.getByText('🎁', hidden)).toBeTruthy();
  await fireEvent.press(row);
  expect(onOpen).toHaveBeenCalledTimes(1);

  // Shown again it is read again: every heart is gathered, more than it takes still reads as full.
  await view.rerender(wrap(<WishRow householdId="home" refreshSignal={1} onOpen={onOpen} />));
  expect(await screen.findByRole('button', { name: '소원: 치킨 파티, 하트 100/100 · 다 모았어요! 소원을 이뤄 보세요' })).toBeTruthy();
  expect(getFamilyWish).toHaveBeenCalledTimes(2);
  expect(rows()).toHaveLength(1);
});

test('a wish with every heart gathered shows a full bar, however many more hearts there are', async () => {
  jest.mocked(getFamilyWish).mockResolvedValue(board(wish({ hearts: 140 })));
  await show(<WishRow householdId="home" onOpen={jest.fn()} />);
  expect(await screen.findByRole('button', { name: '소원: 치킨 파티, 하트 100/100 · 다 모았어요! 소원을 이뤄 보세요' })).toBeTruthy();
  expect(bar()).toBe(100);
});

test('without a wish the row offers to write one down', async () => {
  jest.mocked(getFamilyWish).mockResolvedValue(board(null));
  const onOpen = jest.fn();
  await show(<WishRow householdId="home" onOpen={onOpen} />);
  await fireEvent.press(await screen.findByRole('button', { name: '가족 소원 정하기, 함께 이루고 싶은 일을 정하고 하트를 모아요' }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(rows()).toHaveLength(1);
  expect(screen.queryByTestId('wish-row-bar', hidden)).toBeNull();
  expect(screen.getByText('🎁', hidden)).toBeTruthy();
});

test('the row is not there while it loads or when the board cannot be read, and comes when it can', async () => {
  const first = deferred<WishBoard>();
  jest.mocked(getFamilyWish).mockReturnValueOnce(first.promise);
  const view = await show(<WishRow householdId="home" onOpen={jest.fn()} />);
  nothing();
  // The server does not have the feature yet: nothing is shown, not even an error.
  await act(async () => { first.reject({ code: 'PGRST202', message: 'Could not find the function public.get_family_wish' }); });
  nothing();

  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(wish()));
  await view.rerender(wrap(<WishRow householdId="home" refreshSignal={1} onOpen={jest.fn()} />));
  expect(await screen.findByRole('button', { name: /^소원: 치킨 파티, / })).toBeTruthy();

  // A later read that fails takes it away again rather than leaving an old number.
  jest.mocked(getFamilyWish).mockRejectedValueOnce(new TypeError('Network request failed'));
  await view.rerender(wrap(<WishRow householdId="home" refreshSignal={2} onOpen={jest.fn()} />));
  await waitFor(() => expect(rows()).toEqual([]));
  nothing();
  expect(getFamilyWish).toHaveBeenCalledTimes(3);
});
