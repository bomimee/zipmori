import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { getMyAgeGroup } from '@/features/guardian/guardian';
import { pickPhoto } from '@/features/photos/pickPhoto';
import { buyShoppingItem, createShoppingRequestId, getShoppingList, type BoughtItem, type ShoppingList } from '@/features/shopping/shopping';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import { putFridgeItems, type PutAnswer } from '../fridge';
import { PutAwayView } from '../PutAwayView';
import { readReceipt, type ReceiptRead } from '../receipt';

// Real Reusables components; only the Supabase API boundary and the device's storage are replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me' } }, loading: false }) }));
jest.mock('@/features/shopping/shopping', () => ({ ...jest.requireActual('@/features/shopping/shopping'), getShoppingList: jest.fn(), buyShoppingItem: jest.fn(), createShoppingRequestId: jest.fn() }));
jest.mock('../fridge', () => ({ ...jest.requireActual('../fridge'), putFridgeItems: jest.fn() }));
jest.mock('../receipt', () => ({ ...jest.requireActual('../receipt'), readReceipt: jest.fn() }));
jest.mock('@/features/photos/pickPhoto', () => ({ pickPhoto: jest.fn() }));
jest.mock('@/features/guardian/guardian', () => ({ getMyAgeGroup: jest.fn() }));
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
const view = (refreshSignal = 0, startWithReceipt = false) => wrap(<PutAwayView householdId="home" refreshSignal={refreshSignal} startWithReceipt={startWithReceipt} onOpenFridge={onOpenFridge} onClose={onClose} />);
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
  jest.mocked(getMyAgeGroup).mockResolvedValue({ age_group: 'AT_LEAST_14', guardian_consented_at: null });
  jest.mocked(pickPhoto).mockResolvedValue({ kind: 'picked', photo: { uri: 'file:///receipt.jpg' } });
  jest.mocked(buyShoppingItem).mockImplementation(async ({ itemId }) => {
    const waiting = server.items.find((entry) => entry.id === itemId);
    if (!waiting) throw { code: 'PT404', message: 'NOT_FOUND' };
    server.items = server.items.filter((entry) => entry !== waiting);
    server.bought = [line(waiting.id, waiting.title), ...server.bought];
  });
  mockDevice = {};
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let requests = 0;
  jest.mocked(createShoppingRequestId).mockImplementation(() => `request-${++requests}`);
  server = { supplies: [], items: [], bought: [line('s1', '휴지'), line('s2', '감자'), line('s3', '시금치 200g'), line('s4', '냉동만두'), line('s5', '선물세트용 무언가'), line('s6', '우유')] };
  jest.mocked(getShoppingList).mockImplementation(async () => JSON.parse(JSON.stringify(server)) as ShoppingList);
  jest.mocked(putFridgeItems).mockImplementation(async ({ foods }) => foods.map(({ shoppingItemId, title, place, useBy, suggested, boughtOn }): PutAnswer => {
    server.bought = server.bought.map((entry) => (entry.id === shoppingItemId ? { ...entry, stored: true } : entry));
    return { shoppingItemId: shoppingItemId ?? null, outcome: 'PUT', item: { id: `f-${shoppingItemId}`, title, place, use_by: useBy, days_left: useBy ? 1 : null, version: 1, suggested, days_kept: null, bought_on: boughtOn } };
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
  expect(screen.getByText('권장 날짜는 채소와 과일을 집에서 보통 맛있게 먹을 수 있는 때예요. 상태를 보고 판단해 주세요.')).toBeTruthy();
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
  // Counted from the day it was bought; a day that has passed asks to look at it.
  expect(rows()).toEqual([`시금치, 냉장 · 권장 ${until(3)}`, '우유, 냉장', `당근, 냉장 · 권장 ${until(10)}`, '딸기, 냉장 · 권장 날짜 지남 · 상태를 확인하세요', `무, 냉장 · 권장 ${until(10)}`]);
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
    ['s8', '딸기', 'FRIDGE', addDays(today, -4), true], ['s9', '무', 'PANTRY', null, false]]);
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
  const put = (id: string, title: string): PutAnswer => ({ shoppingItemId: id, outcome: 'PUT', item: { id, title, place: 'FRIDGE', use_by: null, days_left: null, version: 1, suggested: false, days_kept: null, bought_on: null } });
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
  expect(await screen.findByText('냉장고에 넣을 것이 없어요. 장보기에서 산 것을 표시하거나 영수증을 읽으면 여기에 모여요.')).toBeTruthy();
  expect(rows()).toEqual([]);
  expect(screen.queryByRole('button', { name: /냉장고에 넣기$/ })).toBeNull();
  // Nothing recommended, nothing said about it.
  server.bought = [line('s6', '우유')];
  await screen.rerender(view(1));
  expect(await screen.findByRole('button', { name: '1개 냉장고에 넣기' })).toBeTruthy();
  expect([screen.queryByText('언제 샀어요?'), screen.queryByText(/^권장 날짜는/)]).toEqual([null, null]);
  expect(screen.queryByText(/산 것에 그대로 남아요/)).toBeNull();
});

/** The answers to '언제 샀어요?', the chosen one in brackets; null while it is not asked. */
const bought = () => {
  const group = screen.queryByLabelText('언제 샀어요?');
  return group ? within(group).getAllByRole('radio').map(({ props }) => (props.accessibilityState.checked ? `[${props.accessibilityLabel}]` : props.accessibilityLabel)) : null;
};
const answerBought = (name: string) => fireEvent.press(within(screen.getByLabelText('언제 샀어요?')).getByRole('radio', { name }));

test('S24-K-B the day it was all bought is said once above the rows, and changed there for all of them', async () => {
  server.bought = [line('s3', '시금치'), line('s6', '우유'), line('s7', '당근', { bought_at: daysAgo(4) })];
  await render(view());
  await screen.findByLabelText('산 것');
  // As the list recorded it, each its own day.
  expect(screen.getByText('권장 날짜는 장보기와 영수증에 적힌 날부터 세었어요.')).toBeTruthy();
  expect(rows()).toEqual([`시금치, 냉장 · 권장 ${until(3)}`, '우유, 냉장', `당근, 냉장 · 권장 ${until(10)}`]);
  expect(bought()).toBeNull();
  await fireEvent.press(button('산 날 바꾸기'));
  expect(bought()).toEqual(['[적힌 날 그대로]', '오늘', '어제', '2~3일 전', '일주일 전', '모르겠어요']);
  await answerBought('일주일 전');
  expect(bought()?.[4]).toBe('[일주일 전]');
  expect(screen.getByText(`권장 날짜는 ${formatDay(addDays(today, -7), today)}에 산 것으로 세었어요.`)).toBeTruthy();
  expect(rows()).toEqual(['시금치, 냉장 · 권장 날짜 지남 · 상태를 확인하세요', '우유, 냉장', `당근, 냉장 · 권장 ${until(7)}`]);
  // Nobody knows: no date is made up, and the question stays to be answered after all.
  await answerBought('모르겠어요');
  expect(screen.getByText('산 날을 몰라서 권장 날짜를 넣지 않아요.')).toBeTruthy();
  expect(rows()).toEqual(['시금치, 냉장', '우유, 냉장', '당근, 냉장']);
  await answerBought('적힌 날 그대로');
  expect(rows()[2]).toBe(`당근, 냉장 · 권장 ${until(10)}`);
  await answerBought('오늘');
  expect(screen.getByText('권장 날짜는 오늘 산 것으로 세었어요.')).toBeTruthy();
  await answerBought('2~3일 전');
  // A date the person gave is left as it is.
  await fireEvent.press(button(/^당근/));
  await fireEvent.press(button('소비기한 바꾸기'));
  await fireEvent.press(button('소비기한: 한 달 뒤'));
  await answerBought('어제');
  const boughtDays = () => jest.mocked(putFridgeItems).mock.calls.at(-1)![0].foods.map((food) => [food.title, food.useBy, food.suggested, food.boughtOn]);
  // What is not put in now is there again as it was recorded.
  await fireEvent.press(button('우유, 냉장'));
  await fireEvent.press(choice('우유', '안 넣음'));
  await fireEvent.press(button('2개 냉장고에 넣기'));
  expect(boughtDays()).toEqual([['시금치', addDays(today, 2), true, addDays(today, -1)], ['당근', expect.any(String), false, addDays(today, -1)]]);
  await waitFor(() => expect(said()).toEqual(['냉장고에 2개를 넣었어요.']));
  server.bought = [line('t1', '상추', { bought_at: daysAgo(1) }), line('t2', '김치', { bought_at: daysAgo(2) })];
  await screen.rerender(view(1));
  await waitFor(() => expect(rows()).toEqual([`상추, 냉장 · 권장 ${until(4)}`, '김치, 냉장']));
  expect(screen.getByText('권장 날짜는 어제 산 것으로 세었어요.')).toBeTruthy();
  expect(bought()).toBeNull();
  await fireEvent.press(button('2개 냉장고에 넣기'));
  expect(boughtDays()).toEqual([['상추', addDays(today, 4), true, addDays(today, -1)], ['김치', null, false, addDays(today, -2)]]);
});

/** What the function read: "이름" or "이름:칸". */
const receiptOf = (names: string[], part: Partial<ReceiptRead> = {}): ReceiptRead => ({
  items: names.map((name) => name.split(':')).map(([title, hint]) => ({ title, hint: (hint ?? null) as ReceiptRead['items'][number]['hint'] })), boughtOn: null, unread: 0, ...part,
});
const camera = () => button(/^영수증 (?:더 )?찍기$/);
const album = () => button('영수증 사진 앨범에서 고르기');
const titles = () => rows().map((row) => row.replace(/, .*$/, ''));

test('S24-J-B what a receipt says joins the rows, and goes in only when the person puts it in', async () => {
  server = { supplies: [], items: [], bought: [line('s6', '우유')] };
  await render(view());
  await screen.findByLabelText('산 것');
  // Closed until it is asked for; then what is sent, and to whom, is said before a photo can be chosen.
  expect(screen.queryByText(/Anthropic/)).toBeNull();
  expect(getMyAgeGroup).not.toHaveBeenCalled();
  await fireEvent.press(button('영수증으로 채우기'));
  expect(screen.getByText('영수증이나 온라인 주문 화면의 사진을 AI(Claude)가 읽어서 산 것을 아래에 채워요. 틀릴 수 있으니 확인하고 넣어 주세요.')).toBeTruthy();
  expect(screen.getByText('사진은 AI를 운영하는 미국 회사 Anthropic으로 보내고, 그곳에서 보통 30일 안에 지워져요. 집모리는 사진을 저장하지 않아요.')).toBeTruthy();
  expect(screen.getByText('이름·주소·카드 번호는 가리거나 잘라 주세요. 긴 영수증은 나누어 찍고, 하루에 10장까지 읽어요.')).toBeTruthy();
  await waitFor(() => expect(camera()).toBeEnabled());
  let answer!: (read: ReceiptRead) => void;
  jest.mocked(readReceipt).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  await fireEvent.press(camera());
  expect(jest.mocked(pickPhoto).mock.calls).toEqual([['camera', { quality: 0.6 }]]);
  expect(jest.mocked(readReceipt).mock.calls).toEqual([['home', { uri: 'file:///receipt.jpg' }]]);
  expect(said()).toEqual(['AI가 영수증을 읽고 있어요. 조금 걸릴 수 있으니 이 화면을 그대로 두세요.']);
  // One at a time: nothing else is sent meanwhile.
  expect([camera(), album(), button('1개 냉장고에 넣기')].map((node) => node.props.accessibilityState.disabled)).toEqual([true, true, true]);
  // The table's place is preferred to what the reader thinks; what neither knows is asked for.
  await act(async () => { answer(receiptOf(['시금치:FREEZER', '키친타월:NONE', '하리보:PANTRY', '모둠세트', '우유:FRIDGE'], { boughtOn: addDays(today, -1), unread: 2 })); });
  // What was said before the first photo is folded away, so that the rows are in sight; what to cover is for every photo.
  expect([screen.queryByText(/AI\(Claude\)/), screen.queryByText(/Anthropic/)]).toEqual([null, null]);
  expect(screen.getByText(/^이름·주소·카드 번호는 가리거나/)).toBeTruthy();
  expect(said()).toEqual(['AI가 사진 1장에서 5개를 읽었어요. 1개는 장보기의 산 것과 합쳤어요. 글자를 읽지 못한 것이 2개 있어요. 냉장고에서 직접 적어 주세요.']);
  expect(rows()).toEqual(['모둠세트 넣을 곳', '우유, 냉장', `시금치, 냉장 · 권장 ${until(2)}`, '하리보, 실온', '키친타월, 냉장고에 넣지 않아요']);
  expect(screen.getByText('칸은 이름을 보고 미리 골랐어요. 이름이나 칸이 틀린 것만 눌러서 바꿔 주세요.')).toBeTruthy();
  expect(screen.getByText('영수증에서 읽은 것 중 칸을 고르지 않은 1개는 넣지 않아요.')).toBeTruthy();
  expect(screen.queryByText(/산 것에 그대로 남아요/)).toBeNull();
  expect(putFridgeItems).not.toHaveBeenCalled();
  await fireEvent.press(button('3개 냉장고에 넣기'));
  expect(sent()).toEqual([[[['s6', '우유', 'FRIDGE', null, false], [undefined, '시금치', 'FRIDGE', addDays(today, 2), true], [undefined, '하리보', 'PANTRY', null, false]], 'request-1']]);
  await waitFor(() => expect(said()[0]).toBe('냉장고에 3개를 넣었어요.'));
  // What was left out stays; what went in does not come back when the list is read again, nor milk with it.
  await waitFor(() => expect(getShoppingList).toHaveBeenCalledTimes(2));
  expect(rows()).toEqual(['모둠세트 넣을 곳', '키친타월, 냉장고에 넣지 않아요']);
  expect(buyShoppingItem).not.toHaveBeenCalled();
});

test('S24-J-B a name read wrong is corrected in its row, which stays where it is and keeps its place', async () => {
  server = { supplies: [], items: [], bought: [] };
  jest.mocked(readReceipt).mockResolvedValueOnce(receiptOf(['시금지:FRIDGE', '우유', '모둠세트']));
  await render(view(0, true));
  await screen.findByText(/^냉장고에 넣을 것이 없어요/);
  await waitFor(() => expect(album()).toBeEnabled());
  await fireEvent.press(album());
  expect(jest.mocked(pickPhoto).mock.calls).toEqual([['library', { quality: 0.6 }]]);
  await waitFor(() => expect(rows()).toEqual(['모둠세트 넣을 곳', '시금지, 냉장', '우유, 냉장']));
  await fireEvent.press(button('시금지, 냉장'));
  const name = (row: string) => within(screen.getByLabelText(row)).getByLabelText('이름');
  await fireEvent.changeText(name('시금지 바꾸기'), '시금치 ');
  expect(rows()[1]).toBe(`시금치 , 냉장 · 권장 ${until(3)}`);
  // Asked for its place, a name can be corrected as well, and it is asked for until it is chosen.
  await fireEvent.changeText(name('모둠세트 넣을 곳'), '상추');
  expect(rows()[0]).toBe('상추 넣을 곳');
  await fireEvent.press(choice('상추', '🥬 냉장'));
  expect(rows()[0]).toBe(`상추, 냉장 · 권장 ${until(5)}`);
  // Without a name it cannot go: said by the button and in the row, which opens.
  await fireEvent.press(button('우유, 냉장'));
  await fireEvent.changeText(name('우유 바꾸기'), ' ');
  await fireEvent.press(button(/^상추/));
  await fireEvent.press(button('3개 냉장고에 넣기'));
  await waitFor(() => expect(alerts()).toEqual(['이름을 적어 주세요.', '이름을 적어 주세요.']));
  expect(putFridgeItems).not.toHaveBeenCalled();
  await fireEvent.changeText(name('  바꾸기'), '두유');
  expect(alerts()).toEqual([]);
  await fireEvent.press(button('3개 냉장고에 넣기'));
  expect(sent()[0][0]).toEqual([[undefined, '상추', 'FRIDGE', addDays(today, 5), true], [undefined, '시금치', 'FRIDGE', addDays(today, 3), true], [undefined, '두유', 'FRIDGE', null, false]]);
  await waitFor(() => expect(said()[0]).toBe('냉장고에 3개를 넣었어요.'));
  expect(rows()).toEqual([]);

  // A line that was written has the name it was written with.
  server.bought = [line('s1', '김치')];
  await screen.rerender(view(1, true));
  await fireEvent.press(await screen.findByRole('button', { name: '김치, 냉장' }));
  expect(within(screen.getByLabelText('김치 바꾸기')).queryByLabelText('이름')).toBeNull();
});

test('S24-J-B what still waits on the list is marked as bought when it goes in, and what is there already is not put in twice', async () => {
  const waiting = (id: string, title: string) => ({ id, title, created_by: null });
  server = { supplies: [], items: [waiting('w1', '우유'), waiting('w2', '두부'), waiting('w3', '키친타월'), waiting('w4', '콩')], bought: [line('b1', '계란', { stored: true })] };
  jest.mocked(readReceipt).mockResolvedValueOnce(receiptOf(['계란', '우유 2개', '두부', '키친타월', '양파']));
  await render(view(0, true));
  await waitFor(() => expect(camera()).toBeEnabled());
  await fireEvent.press(camera());
  await waitFor(() => expect(said()).toEqual(['AI가 사진 1장에서 5개를 읽었어요. 1개는 이미 냉장고에 넣은 것이라 뺐어요.']));
  expect(titles()).toEqual(['우유 2개', '두부', '양파', '키친타월']);
  expect(screen.getByText("넣으면 '살 것'에서도 산 것으로 표시돼요: 우유 2개, 두부")).toBeTruthy();
  expect(buyShoppingItem).not.toHaveBeenCalled();

  // The connection is lost after the first was marked: what was chosen stays, and pressing again goes on.
  await fireEvent.press(button('두부, 냉장'));
  await fireEvent.press(choice('두부', '❄️ 냉동'));
  jest.mocked(putFridgeItems).mockRejectedValueOnce(new TypeError('Network request failed'));
  // Someone took tofu off the list meanwhile.
  server.items = server.items.filter((entry) => entry.id !== 'w2');
  await fireEvent.press(button('3개 냉장고에 넣기'));
  await waitFor(() => expect(alerts()).toEqual(['네트워크를 확인하고 다시 시도해 주세요.']));
  expect(jest.mocked(buyShoppingItem).mock.calls.map(([input]) => input)).toEqual([{ householdId: 'home', itemId: 'w1' }, { householdId: 'home', itemId: 'w2' }]);
  await screen.rerender(view(1, true));
  await waitFor(() => expect(screen.queryByText(/^넣으면 '살 것'에서도/)).toBeNull());
  // Milk is a bought line now, under the name it was written with; tofu only what the receipt says, still frozen.
  expect(rows()).toEqual(['우유, 냉장', '두부, 냉동', `양파, 실온 · 권장 ${until(21)}`, '키친타월, 냉장고에 넣지 않아요']);
  await fireEvent.press(button('3개 냉장고에 넣기'));
  expect(sent()[1][0]).toMatchObject([['w1', '우유', 'FRIDGE', null, false], [undefined, '두부', 'FREEZER', null, false], [undefined, '양파', 'PANTRY', addDays(today, 21), true]]);
  await waitFor(() => expect(said()[0]).toBe('냉장고에 3개를 넣었어요.'));
  await waitFor(() => expect(titles()).toEqual(['키친타월']));
  expect(server.items.map((entry) => entry.title)).toEqual(['키친타월', '콩']);
});

test('S24-J-B a marked line that went in leaves at once, and one put back meanwhile stays to be dealt with', async () => {
  server = { supplies: [], items: ['우유', '두부', '치즈', '햄'].map((title, index) => ({ id: `w${index}`, title, created_by: null })), bought: [] };
  jest.mocked(readReceipt).mockResolvedValueOnce(receiptOf(['우유', '두부', '치즈', '햄']));
  await render(view(0, true));
  await waitFor(() => expect(camera()).toBeEnabled());
  await fireEvent.press(camera());
  expect(await screen.findByText("넣으면 '살 것'에서도 산 것으로 표시돼요: 우유, 두부, 치즈 외 1개")).toBeTruthy();
  // Changed before it was known as a bought line, the date and then the place go on together.
  await fireEvent.press(button('햄, 냉장'));
  await fireEvent.press(button('소비기한 넣기'));
  await fireEvent.press(button('소비기한: 일주일 뒤'));
  jest.mocked(putFridgeItems).mockResolvedValueOnce([{ shoppingItemId: 'w0', outcome: 'PUT', item: null }, { shoppingItemId: 'w1', outcome: 'ALREADY', item: null },
    { shoppingItemId: 'w2', outcome: 'GONE', item: null }, { shoppingItemId: 'w3', outcome: 'GONE', item: null }]);
  let next!: () => void;
  jest.mocked(getShoppingList).mockImplementationOnce(() => new Promise((resolve) => { next = () => resolve(JSON.parse(JSON.stringify(server)) as ShoppingList); }));
  await fireEvent.press(button('4개 냉장고에 넣기'));
  await waitFor(() => expect(said()[0]).toBe('냉장고에 1개를 넣었어요. 3개는 다른 가족이 먼저 넣었거나 살 것으로 되돌려서 그대로 두었어요.'));
  expect(titles()).toEqual(['치즈', '햄']);
  server.bought = server.bought.map((entry) => ({ ...entry, stored: entry.id === 'w0' || entry.id === 'w1' }));
  await act(async () => { next(); });
  await waitFor(() => expect(screen.queryByText(/^넣으면 '살 것'에서도/)).toBeNull());
  // Bought lines now, the latest first.
  expect(rows()).toEqual([`햄, 냉장 · ${until(7)}`, '치즈, 냉장']);
  await fireEvent.press(button(`햄, 냉장 · ${until(7)}`));
  await fireEvent.press(choice('햄', '❄️ 냉동'));
  expect(rows()).toContain(`햄, 냉동 · ${until(7)}`);
});

test('S24-J-B several photos make one list, a hundred go in at once, and a photo that says nothing is said', async () => {
  server = { supplies: [], items: [], bought: [] };
  const many = Array.from({ length: 101 }, (_, index) => `${String.fromCharCode(0xac00 + index * 28)}두부`);
  jest.mocked(readReceipt).mockResolvedValueOnce(receiptOf([])).mockResolvedValueOnce(receiptOf(many)).mockResolvedValueOnce(receiptOf([many[0], '김치']))
    .mockResolvedValueOnce(receiptOf([]));
  await render(view(0, true));
  await waitFor(() => expect(camera()).toBeEnabled());
  await fireEvent.press(camera());
  await waitFor(() => expect(said()).toEqual(['방금 사진에서는 산 것을 찾지 못했어요. 영수증이 크고 또렷하게 나오게 다시 찍어 주세요.']));
  await fireEvent.press(button('영수증 더 찍기'));
  await waitFor(() => expect(said()).toEqual(['AI가 사진 2장에서 101개를 읽었어요.']));
  expect(screen.getByText('한 번에 100개까지 넣어요. 나머지는 그다음에 넣을 수 있어요.')).toBeTruthy();
  await fireEvent.press(button('100개 냉장고에 넣기'));
  await waitFor(() => expect(said()[0]).toBe('냉장고에 100개를 넣었어요.'));
  expect(sent()[0][0]).toHaveLength(100);
  expect(titles()).toEqual([many[100]]);
  expect(screen.queryByText(/^한 번에 100개까지/)).toBeNull();
  // The next photo overlaps with what is in the fridge already.
  await fireEvent.press(button('영수증 더 찍기'));
  await waitFor(() => expect(said()).toEqual(['AI가 사진 3장에서 102개를 읽었어요. 앞 사진과 겹치는 1개는 뺐어요.']));
  expect(titles()).toEqual([many[100], '김치']);
  await fireEvent.press(button('영수증 더 찍기'));
  await waitFor(() => expect(said()).toEqual(['AI가 사진 4장에서 102개를 읽었어요. 방금 사진에서는 산 것을 찾지 못했어요. 영수증이 크고 또렷하게 나오게 다시 찍어 주세요.']));
});

test('S24-J-B not choosing a photo says nothing; a refusal is said where the photo is taken, and what was read stays', async () => {
  server = { supplies: [], items: [], bought: [] };
  await render(view(0, true));
  await waitFor(() => expect(camera()).toBeEnabled());
  jest.mocked(pickPhoto).mockResolvedValueOnce({ kind: 'canceled' });
  await fireEvent.press(album());
  expect([said(), alerts()]).toEqual([[], []]);
  jest.mocked(pickPhoto).mockResolvedValueOnce({ kind: 'denied' });
  await fireEvent.press(camera());
  await waitFor(() => expect(alerts()).toEqual(['카메라 권한이 없어 찍을 수 없어요. 기기 설정에서 카메라 권한을 허용하거나 앨범에서 골라 주세요.']));
  expect(readReceipt).not.toHaveBeenCalled();
  jest.mocked(readReceipt).mockResolvedValueOnce(receiptOf(['우유']));
  await fireEvent.press(camera());
  await waitFor(() => expect(rows()).toEqual(['우유, 냉장']));
  expect(alerts()).toEqual([]);
  jest.mocked(readReceipt).mockRejectedValueOnce(Object.assign(new Error('RECEIPT_LIMIT'), { code: '' }));
  await fireEvent.press(camera());
  await waitFor(() => expect(alerts()).toEqual(['영수증은 하루에 10장까지 읽을 수 있어요. 내일 다시 쓸 수 있어요.']));
  // Not said twice, nor beside what the photo before it gave.
  expect(said()).toEqual([]);
  expect(rows()).toEqual(['우유, 냉장']);
  expect(camera()).toBeEnabled();
});

test('S24-J-B an account under 14 is told that it is not for them; when the age cannot be read the server decides', async () => {
  server = { supplies: [], items: [], bought: [] };
  let age!: (value: Awaited<ReturnType<typeof getMyAgeGroup>>) => void;
  jest.mocked(getMyAgeGroup).mockImplementationOnce(() => new Promise((resolve) => { age = resolve; }));
  const { unmount } = await render(view(0, true));
  await screen.findByText(/^냉장고에 넣을 것이 없어요/);
  expect([camera(), album()].map((node) => node.props.accessibilityState.disabled)).toEqual([true, true]);
  await act(async () => { age({ age_group: 'UNDER_14', guardian_consented_at: '2026-12-29T00:00:00Z' }); });
  expect(screen.getByText('영수증 읽기는 만 14세 이상만 쓸 수 있어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /영수증/ })).toBeNull();
  await unmount();
  jest.mocked(getMyAgeGroup).mockRejectedValueOnce(new TypeError('Network request failed'));
  await render(view(0, true));
  await screen.findByText(/^냉장고에 넣을 것이 없어요/);
  await waitFor(() => expect(camera()).toBeEnabled());
  expect(alerts()).toEqual([]);
});
