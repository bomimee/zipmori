import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ShoppingRow } from '../ShoppingRow';
import { getShoppingList, type ShoppingItem, type ShoppingList, type ShoppingSupply } from '../shopping';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('../shopping', () => ({ ...jest.requireActual('../shopping'), getShoppingList: jest.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}
const filter: ShoppingSupply = {
  consumable_id: 'c1', round: 2, title: '정수기 필터', item_name: '거실 정수기', days_left: 3, status: 'DUE_SOON', model_number: null, purchase_url: null,
};
const line = (id: string, title: string): ShoppingItem => ({ id, title, created_by: 'dad-account' });
const list = (given: Partial<ShoppingList> = {}): ShoppingList => ({ supplies: [], items: [], bought: [], ...given });
const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const show = (element: ReactElement) => render(wrap(element));
const rows = () => screen.queryAllByRole('button').map((row) => row.props.accessibilityLabel);
const hidden = { includeHiddenElements: true };
const nothing = () => {
  expect(rows()).toEqual([]);
  expect(screen.queryByText('🛒', hidden)).toBeNull();
  expect(screen.queryByText(/장보기|살 것/)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
});
afterEach(() => { jest.restoreAllMocks(); });

test('the home row counts what waits and names the first of it; it is not there until the list is read', async () => {
  const first = deferred<ShoppingList>();
  jest.mocked(getShoppingList).mockReturnValueOnce(first.promise);
  const onOpen = jest.fn();
  await show(<ShoppingRow householdId="home" onOpen={onOpen} />);
  nothing();
  expect(getShoppingList).toHaveBeenCalledTimes(1);
  expect(getShoppingList).toHaveBeenCalledWith('home');
  // What was bought is not counted: only what still waits.
  await act(async () => { first.resolve(list({
    supplies: [filter], items: [line('s1', '우유'), line('s2', '달걀')],
    bought: [{ id: 's3', title: '쌀', consumable_id: null, bought_by: null, bought_at: '2027-01-03T09:00:00Z' }],
  })); });
  expect(rows()).toEqual(['장보기 목록, 살 것 3개 · 정수기 필터, 우유 외 1개']);
  expect(screen.getByText('장보기 목록')).toBeTruthy();
  expect(screen.getByText('살 것 3개 · 정수기 필터, 우유 외 1개')).toBeTruthy();
  // The picture is decoration: the row is read as its two lines.
  expect(screen.queryByText('🛒')).toBeNull();
  expect(screen.getByText('🛒', hidden)).toBeTruthy();
  expect(onOpen).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '장보기 목록, 살 것 3개 · 정수기 필터, 우유 외 1개' }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(getShoppingList).toHaveBeenCalledTimes(1);
});

test('with nothing to buy the row stays as the way to write something down', async () => {
  jest.mocked(getShoppingList).mockResolvedValueOnce(list({ bought: [{ id: 's3', title: '쌀', consumable_id: null, bought_by: null, bought_at: '2027-01-03T09:00:00Z' }] }));
  const onOpen = jest.fn();
  await show(<ShoppingRow householdId="home" onOpen={onOpen} />);
  await fireEvent.press(await screen.findByRole('button', { name: '장보기 목록, 살 것이 없어요. 필요한 것을 적어 두세요' }));
  expect(onOpen).toHaveBeenCalledTimes(1);
});

test('a list that cannot be read leaves the home without the row and without an error', async () => {
  // Before the server has the feature, offline, or without the right to read: a hint is simply not there.
  for (const failure of [{ code: 'PGRST202', message: 'Could not find the function' }, new TypeError('Network request failed'),
    { code: '42501', message: 'NOT_MEMBER' }]) {
    const first = deferred<ShoppingList>();
    jest.mocked(getShoppingList).mockReturnValueOnce(first.promise);
    const shown = await show(<ShoppingRow householdId="home" onOpen={jest.fn()} />);
    await act(async () => { first.reject(failure); });
    nothing();
    await shown.unmount();
  }
  expect(getShoppingList).toHaveBeenCalledTimes(3);
});

test('shown again the row reads the list again; the last one stays until the answer, and a failure then takes the row away', async () => {
  jest.mocked(getShoppingList).mockResolvedValueOnce(list({ items: [line('s1', '우유')] }));
  const shown = await show(<ShoppingRow householdId="home" onOpen={jest.fn()} />);
  await waitFor(() => expect(rows()).toEqual(['장보기 목록, 살 것 1개 · 우유']));
  const again = deferred<ShoppingList>();
  jest.mocked(getShoppingList).mockReturnValueOnce(again.promise);
  await shown.rerender(wrap(<ShoppingRow householdId="home" refreshSignal={1} onOpen={jest.fn()} />));
  expect(getShoppingList).toHaveBeenCalledTimes(2);
  expect(rows()).toEqual(['장보기 목록, 살 것 1개 · 우유']);
  await act(async () => { again.resolve(list({ items: [line('s1', '우유'), line('s2', '달걀')] })); });
  expect(rows()).toEqual(['장보기 목록, 살 것 2개 · 우유, 달걀']);
  // The same signal again reads nothing.
  await shown.rerender(wrap(<ShoppingRow householdId="home" refreshSignal={1} onOpen={jest.fn()} />));
  expect(getShoppingList).toHaveBeenCalledTimes(2);

  jest.mocked(getShoppingList).mockRejectedValueOnce(new TypeError('Network request failed'));
  await shown.rerender(wrap(<ShoppingRow householdId="home" refreshSignal={2} onOpen={jest.fn()} />));
  await waitFor(() => expect(rows()).toEqual([]));
  nothing();
  // Another household is another list: the first one is not shown while it loads.
  jest.mocked(getShoppingList).mockResolvedValueOnce(list({ items: [line('s1', '우유')] }));
  await shown.rerender(wrap(<ShoppingRow householdId="home" refreshSignal={3} onOpen={jest.fn()} />));
  await waitFor(() => expect(rows()).toEqual(['장보기 목록, 살 것 1개 · 우유']));
  const other = deferred<ShoppingList>();
  jest.mocked(getShoppingList).mockReturnValueOnce(other.promise);
  await shown.rerender(wrap(<ShoppingRow householdId="other-home" refreshSignal={3} onOpen={jest.fn()} />));
  expect(getShoppingList).toHaveBeenLastCalledWith('other-home');
  nothing();
  await act(async () => { other.resolve(list({ supplies: [filter] })); });
  expect(rows()).toEqual(['장보기 목록, 살 것 1개 · 정수기 필터']);
});
