import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createShoppingRequestId, getShoppingList, type BoughtItem, type ShoppingList } from '@/features/shopping/shopping';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import { putFridgeItems, type PutAnswer } from '../fridge';
import { PutAwayView } from '../PutAwayView';

// Real Reusables components; only the Supabase API boundary and the device's storage are replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me' } }, loading: false }) }));
jest.mock('@/features/shopping/shopping', () => ({ ...jest.requireActual('@/features/shopping/shopping'), getShoppingList: jest.fn(), createShoppingRequestId: jest.fn() }));
jest.mock('../fridge', () => ({ ...jest.requireActual('../fridge'), putFridgeItems: jest.fn() }));
let mockDevice: Record<string, string>;
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockDevice[key] ?? null,
  setItemAsync: async (key: string, value: string) => { mockDevice[key] = value; },
  deleteItemAsync: async (key: string) => { delete mockDevice[key]; },
}));

const today = householdToday();
const until = (days: number) => `${formatDay(addDays(today, days), today)}까지`;
const line = (id: string, title: string, rest: Partial<BoughtItem> = {}): BoughtItem =>
  ({ id, title, consumable_id: null, bought_by: 'me', bought_at: new Date().toISOString(), stored: false, ...rest });
/** The time of day does not matter: the household's day some days ago. */
const daysAgo = (days: number) => `${addDays(today, -days)}T03:00:00Z`;

const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const onOpenFridge = jest.fn();
const onClose = jest.fn();
const view = (refreshSignal = 0) => wrap(<PutAwayView householdId="home" refreshSignal={refreshSignal} onOpenFridge={onOpenFridge} onClose={onClose} />);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
/** Each line as it is read: a row by its name and what it says, one that is asked about by its question. */
const rows = () => {
  const list = screen.queryByLabelText('산 것');
  return list ? within(list).queryAllByLabelText(/, (?:냉장|냉동|실온|냉장고에 넣지)|넣을 곳$/).map((node) => String(node.props.accessibilityLabel)) : [];
};
const choice = (title: string, place: string) => within(screen.getByLabelText(`${title} 칸`)).getByRole('radio', { name: place });
const chosen = (title: string) => within(screen.getByLabelText(`${title} 칸`)).getAllByRole('radio').filter((radio) => radio.props.accessibilityState.checked).map((radio) => radio.props.accessibilityLabel);
const said = () => screen.queryAllByRole('status').map((node) => node.props.children);
const alerts = () => screen.queryAllByRole('alert').map((node) => node.props.children);
const sent = () => jest.mocked(putFridgeItems).mock.calls.map(([input, request]) => [input.foods.map((food) => [food.shoppingItemId, food.title, food.place, food.useBy, food.suggested]), request]);

/** A stand-in for the server: what is put in is marked on the list the next read answers with. */
let server: ShoppingList;
beforeEach(() => {
  jest.resetAllMocks();
  mockDevice = {};
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let requests = 0;
  jest.mocked(createShoppingRequestId).mockImplementation(() => `request-${++requests}`);
  server = { supplies: [], items: [], bought: [line('s1', '휴지'), line('s2', '감자'), line('s3', '시금치 200g'), line('s4', '냉동만두'), line('s5', '선물세트용 무언가'), line('s6', '우유')] };
  jest.mocked(getShoppingList).mockImplementation(async () => JSON.parse(JSON.stringify(server)) as ShoppingList);
  jest.mocked(putFridgeItems).mockImplementation(async ({ foods }) => foods.map(({ shoppingItemId, title, place, useBy, suggested }): PutAnswer => {
    server.bought = server.bought.map((entry) => (entry.id === shoppingItemId ? { ...entry, stored: true } : entry));
    return { shoppingItemId: shoppingItemId!, outcome: 'PUT', item: { id: `f-${shoppingItemId}`, title, place, use_by: useBy, days_left: useBy ? 1 : null, version: 1, suggested, days_kept: null } };
  }));
});
afterEach(() => { jest.restoreAllMocks(); });

test('S24-J-A everything bought has its place already, and one press puts all of it in', async () => {
  let read!: () => void;
  jest.mocked(getShoppingList).mockImplementationOnce(() => new Promise((resolve) => { read = () => resolve(JSON.parse(JSON.stringify(server)) as ShoppingList); }));
  await render(view());
  expect(screen.getByText('산 것을 불러오고 있어요.')).toBeTruthy();
  await act(async () => { read(); });
  expect(await screen.findByText('칸은 이름을 보고 미리 골랐어요. 틀린 것만 눌러서 바꿔 주세요.')).toBeTruthy();
  // What the app cannot place first, then by place; what stays out last.
  expect(rows()).toEqual(['선물세트용 무언가 넣을 곳', `시금치 200g, 냉장 · 권장 ${until(3)}`, '우유, 냉장', '냉동만두, 냉동', `감자, 실온 · 권장 ${until(14)}`, '휴지, 냉장고에 넣지 않아요']);
  expect(screen.getByText('채소와 과일의 권장 날짜는 집에서 보통 맛있게 먹을 수 있는 때예요. 산 날부터 세었고, 상태를 보고 판단해 주세요.')).toBeTruthy();
  expect(chosen('선물세트용 무언가')).toEqual([]);
  expect(screen.getByText('칸을 고르지 않은 1개는 산 것에 그대로 남아요.')).toBeTruthy();
  await fireEvent.press(button('4개 냉장고에 넣기'));
  expect(sent()).toEqual([[[['s3', '시금치 200g', 'FRIDGE', addDays(today, 3), true], ['s6', '우유', 'FRIDGE', null, false], ['s4', '냉동만두', 'FREEZER', null, false], ['s2', '감자', 'PANTRY', addDays(today, 14), true]], 'request-1']]);
  expect(jest.mocked(putFridgeItems).mock.calls[0][0].householdId).toBe('home');
  await waitFor(() => expect(said()).toEqual(['냉장고에 4개를 넣었어요.']));
  await waitFor(() => expect(getShoppingList).toHaveBeenCalledTimes(2));
  // What was left out is still there to be dealt with.
  expect(rows()).toEqual(['선물세트용 무언가 넣을 곳', '휴지, 냉장고에 넣지 않아요']);
  expect(button('넣을 것이 없어요').props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.press(button('냉장고 보기'));
  await fireEvent.press(button('장보기로 가기'));
  expect([onOpenFridge.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1]);
});

test('S24-J-A only what is wrong is changed; it stays in its row, and is right the next time', async () => {
  await render(view());
  await screen.findByLabelText('산 것');
  await fireEvent.press(choice('선물세트용 무언가', '🥫 실온'));
  await fireEvent.press(button(/^감자, 실온/));
  expect(chosen('감자')).toEqual(['🥫 실온']);
  await fireEvent.press(choice('감자', '🥬 냉장'));
  // The days are the ones of the place it goes to.
  expect(rows()).toEqual(['선물세트용 무언가, 실온', `시금치 200g, 냉장 · 권장 ${until(3)}`, '우유, 냉장', '냉동만두, 냉동', `감자, 냉장 · 권장 ${until(10)}`, '휴지, 냉장고에 넣지 않아요']);
  // One row is open at a time, and pressing it again closes it.
  await fireEvent.press(button('우유, 냉장'));
  expect(screen.queryByLabelText('감자 칸')).toBeNull();
  await fireEvent.press(choice('우유', '안 넣음'));
  expect(screen.queryByRole('button', { name: '소비기한 넣기' })).toBeNull();
  await fireEvent.press(button('우유, 냉장고에 넣지 않아요'));
  expect(screen.queryByLabelText('우유 칸')).toBeNull();
  await fireEvent.press(button('4개 냉장고에 넣기'));
  expect(sent()[0][0]).toEqual([['s5', '선물세트용 무언가', 'PANTRY', null, false], ['s3', '시금치 200g', 'FRIDGE', addDays(today, 3), true], ['s4', '냉동만두', 'FREEZER', null, false], ['s2', '감자', 'FRIDGE', addDays(today, 10), true]]);
  await waitFor(() => expect(said()).toEqual(['냉장고에 4개를 넣었어요.']));

  // Bought again another day: where the person put them, whatever amount is written.
  server.bought = [line('t1', '감자 3kg'), line('t2', '우유 2개'), line('t3', '선물세트용 무언가'), line('t4', '양파')];
  await screen.rerender(view(1));
  await waitFor(() => expect(rows()).toEqual([`감자 3kg, 냉장 · 권장 ${until(10)}`, '선물세트용 무언가, 실온', `양파, 실온 · 권장 ${until(21)}`, '우유 2개, 냉장고에 넣지 않아요']));
  expect(said()).toEqual([]);
});

test('S24-J-A a date is optional: the recommended one can be left out or changed, and a printed one given', async () => {
  server.bought = [line('s3', '시금치'), line('s6', '우유'), line('s7', '당근', { bought_at: daysAgo(4) }), line('s8', '딸기', { bought_at: daysAgo(6) }), line('s9', '무')];
  await render(view());
  await screen.findByLabelText('산 것');
  // Counted from the day it was bought, but never a day that has passed.
  expect(rows()).toEqual([`시금치, 냉장 · 권장 ${until(3)}`, '우유, 냉장', `당근, 냉장 · 권장 ${until(10)}`, '딸기, 냉장 · 권장 오늘까지', `무, 냉장 · 권장 ${until(10)}`]);
  await fireEvent.press(button(/^시금치/));
  await fireEvent.press(button('권장 날짜 빼기'));
  expect(rows()[0]).toBe('시금치, 냉장');
  await fireEvent.press(button('우유, 냉장'));
  await fireEvent.press(button('소비기한 넣기'));
  await fireEvent.press(button('소비기한: 일주일 뒤'));
  expect(rows()[1]).toBe(`우유, 냉장 · ${until(7)}`);
  await fireEvent.press(button(/^당근/));
  await fireEvent.press(button('소비기한 바꾸기'));
  await fireEvent.press(button('소비기한: 한 달 뒤'));
  expect(rows()[2]).not.toContain('권장');
  // Taken out and taken again, the recommended one goes on following the place.
  await fireEvent.press(button(/^무,/));
  await fireEvent.press(button('권장 날짜 빼기'));
  await fireEvent.press(button(`권장 날짜 넣기: ${until(10)}`));
  await fireEvent.press(choice('무', '🥫 실온'));
  expect(rows()[4]).toBe('무, 실온');

  // A date that is none: said by the button and in the row, which opens; nothing is sent.
  await fireEvent.press(button('우유, 냉장 · ' + until(7)));
  const field = () => screen.getByLabelText(/^소비기한 \(선택/);
  await fireEvent.changeText(field(), '내일');
  expect(alerts()).toEqual([]);
  expect(rows()[1]).toBe('우유, 냉장');
  await fireEvent.press(button('우유, 냉장'));
  await fireEvent.press(button('5개 냉장고에 넣기'));
  const wrong = '소비기한은 2026-12-31처럼 적어 주세요.';
  await waitFor(() => expect(alerts()).toEqual([wrong, `우유: ${wrong}`]));
  expect(putFridgeItems).not.toHaveBeenCalled();
  await fireEvent.changeText(field(), addDays(today, 5));
  expect(alerts()).toEqual([]);
  await fireEvent.press(button('5개 냉장고에 넣기'));
  expect(sent()[0][0]).toMatchObject([['s3', '시금치', 'FRIDGE', null, false], ['s6', '우유', 'FRIDGE', addDays(today, 5), false], ['s7', '당근', 'FRIDGE', expect.any(String), false],
    ['s8', '딸기', 'FRIDGE', today, true], ['s9', '무', 'PANTRY', null, false]]);
  await waitFor(() => expect(said()).toEqual(['냉장고에 5개를 넣었어요.']));
  expect(screen.queryByLabelText('산 것')).toBeNull();
  expect(screen.queryByText(/^냉장고에 넣을 것이 없어요/)).toBeNull();
});

test('S24-J-A what the family dealt with meanwhile is said, and a failure on the way sends the same request again', async () => {
  server.bought = [line('s3', '시금치'), line('s6', '우유'), line('s4', '만두')];
  await render(view());
  await screen.findByLabelText('산 것');
  jest.mocked(putFridgeItems).mockRejectedValueOnce(new TypeError('Network request failed'));
  await fireEvent.press(button('3개 냉장고에 넣기'));
  await waitFor(() => expect(alerts()).toEqual(['네트워크를 확인하고 다시 시도해 주세요.']));
  expect(rows()).toHaveLength(3);
  let answer!: () => void;
  jest.mocked(putFridgeItems).mockImplementationOnce(() => new Promise((resolve) => { answer = () => {
    server.bought = [{ ...server.bought[0], stored: true }, { ...server.bought[1], stored: true }];
    resolve([{ shoppingItemId: 's3', outcome: 'PUT', item: null }, { shoppingItemId: 's6', outcome: 'ALREADY', item: null }, { shoppingItemId: 's4', outcome: 'GONE', item: null }]);
  }; }));
  await fireEvent.press(button('3개 냉장고에 넣기'));
  // One at a time, and nothing is changed under it.
  expect(button('3개 냉장고에 넣기').props.accessibilityState).toMatchObject({ disabled: true });
  expect(button('우유, 냉장').props.accessibilityState).toMatchObject({ disabled: true });
  let read!: () => void;
  jest.mocked(getShoppingList).mockImplementationOnce(() => new Promise((resolve) => { read = () => resolve(JSON.parse(JSON.stringify(server)) as ShoppingList); }));
  await act(async () => { answer(); });
  // What is in the fridge, whoever put it there, leaves at once; the rest when the list is read again.
  expect(rows()).toEqual(['만두, 냉동']);
  await act(async () => { read(); });
  expect(sent().map(([, request]) => request)).toEqual(['request-1', 'request-1']);
  expect(said()).toEqual(['냉장고에 1개를 넣었어요. 2개는 다른 가족이 먼저 넣었거나 살 것으로 되돌려서 그대로 두었어요.']);
  await waitFor(() => expect(rows()).toEqual([]));

  // All of it dealt with by others: only that is said.
  server.bought = [line('s4', '만두')];
  await screen.rerender(view(1));
  jest.mocked(putFridgeItems).mockResolvedValueOnce([{ shoppingItemId: 's4', outcome: 'ALREADY', item: null }]);
  await fireEvent.press(await screen.findByRole('button', { name: '1개 냉장고에 넣기' }));
  await waitFor(() => expect(said()).toEqual(['1개는 다른 가족이 먼저 넣었거나 살 것으로 되돌려서 그대로 두었어요.']));

  // The fridge is full: said, and everything is still here.
  await screen.rerender(view(2));
  jest.mocked(putFridgeItems).mockRejectedValueOnce({ code: 'PT409', message: 'FRIDGE_FULL' });
  await waitFor(() => expect(said()).toEqual([]));
  await fireEvent.press(await screen.findByRole('button', { name: '1개 냉장고에 넣기' }));
  await waitFor(() => expect(alerts()).toEqual(['냉장고에는 200개까지 적을 수 있어요. 다 먹은 것을 뺀 뒤에 다시 시도해 주세요.']));
  expect(rows()).toEqual(['만두, 냉동']);
});

test('S24-J-A a server that cannot keep a recommended date is said to have left it out', async () => {
  server.bought = [line('s3', '시금치'), line('s6', '우유')];
  await render(view());
  await screen.findByLabelText('산 것');
  const put = (id: string, title: string): PutAnswer => ({ shoppingItemId: id, outcome: 'PUT', item: { id, title, place: 'FRIDGE', use_by: null, days_left: null, version: 1, suggested: false, days_kept: null } });
  jest.mocked(putFridgeItems).mockResolvedValueOnce([put('s3', '시금치'), put('s6', '우유')]);
  await fireEvent.press(button('2개 냉장고에 넣기'));
  await waitFor(() => expect(said()).toEqual(['냉장고에 2개를 넣었어요. 권장 날짜는 서버를 업데이트한 뒤부터 함께 저장돼요.']));
});

test('S24-J-A with nothing to put in it says so, and a list that cannot be read can be asked for again', async () => {
  server.bought = [line('s1', '두부', { stored: true }), line('s2', '정수 필터', { consumable_id: 'c1', stored: undefined })];
  jest.mocked(getShoppingList).mockRejectedValueOnce(new TypeError('Network request failed'));
  await render(view());
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.press(button('산 것 다시 불러오기'));
  expect(await screen.findByText('냉장고에 넣을 것이 없어요. 장보기에서 산 것을 표시하면 여기에 모여요.')).toBeTruthy();
  expect(rows()).toEqual([]);
  expect(screen.queryByRole('button', { name: /냉장고에 넣기$/ })).toBeNull();
  // Nothing recommended, nothing said about it.
  server.bought = [line('s6', '우유')];
  await screen.rerender(view(1));
  expect(await screen.findByRole('button', { name: '1개 냉장고에 넣기' })).toBeTruthy();
  expect(screen.queryByText(/^채소와 과일의 권장 날짜는/)).toBeNull();
  expect(screen.queryByText(/산 것에 그대로 남아요/)).toBeNull();
});
