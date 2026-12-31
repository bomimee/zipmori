import type { ReactElement } from 'react';
import { AppState, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import { colors } from '@/shared/ui/theme';
import {
  addFridgeItem, createFridgeRequestId, finishFridgeItem, getFridge, putFridgeItems, splitFridgeItem, updateFridgeItem, type FridgeItem,
} from '../fridge';
import { FridgeView } from '../FridgeView';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock('../fridge', () => ({
  ...jest.requireActual('../fridge'), getFridge: jest.fn(), addFridgeItem: jest.fn(), updateFridgeItem: jest.fn(), finishFridgeItem: jest.fn(),
  putFridgeItems: jest.fn(), splitFridgeItem: jest.fn(), createFridgeRequestId: jest.fn(),
}));

const today = householdToday();
const food = (id: string, title: string, place: FridgeItem['place'], days: number | null, version = 1): FridgeItem =>
  ({ id, title, place, use_by: days === null ? null : addDays(today, days), days_left: days, version, suggested: false, days_kept: null, bought_on: null });
const yogurt = food('f1', '요구르트', 'FRIDGE', -2);
const milk = food('f2', '우유', 'FRIDGE', 3, 2);
const dumplings = food('f3', '만두', 'FREEZER', 40);
const rice = food('f4', '쌀', 'PANTRY', null);
const day = (days: number) => `${formatDay(addDays(today, days), today)}까지`;
const milkRow = `우유, D-3, 냉장 · ${day(3)}`;

const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const view = (refreshSignal = 0, householdId = 'home') => wrap(<FridgeView householdId={householdId} refreshSignal={refreshSignal} />);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const maybe = (name: string) => screen.queryByRole('button', { name });
/** The rows by the name a screen reader gives them. */
const rows = () => {
  const list = screen.queryByLabelText('냉장고에 있는 것');
  return list ? within(list).getAllByRole('button', { name: /^다 먹었어요: / }).map((chip) => String(chip.props.accessibilityLabel).slice('다 먹었어요: '.length)) : [];
};
/** The parts of the list, in order. */
const headings = () => within(screen.getByLabelText('냉장고에 있는 것')).queryAllByRole('header').map((node) => node.props.children);
const field = () => screen.getByLabelText('냉장고에 넣을 것 적기');
const place = (name: string) => screen.getByRole('radio', { name });
const said = () => screen.queryAllByRole('status').map((node) => node.props.children);
const alerts = () => screen.queryAllByRole('alert').map((node) => node.props.children);
const offline = () => new TypeError('Network request failed');
const offlineText = '네트워크를 확인하고 다시 시도해 주세요.';

/** A stand-in for the server: the list it would answer with, changed by the commands as the server changes it. */
let server: FridgeItem[];
beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let requests = 0;
  jest.mocked(createFridgeRequestId).mockImplementation(() => `request-${++requests}`);
  server = [yogurt, milk, dumplings, rice];
  // As the server lists it: by date, what has none last, and otherwise as put in.
  jest.mocked(getFridge).mockImplementation(async () => (JSON.parse(JSON.stringify(server)) as FridgeItem[])
    .sort((a, b) => (a.use_by ?? '9999').localeCompare(b.use_by ?? '9999')));
  let made = 0;
  jest.mocked(addFridgeItem).mockImplementation(async ({ title, place: where, useBy, suggested, boughtOn }) => {
    const item = { ...food(`n${++made}`, title, where, null), use_by: useBy, days_left: useBy === null ? null : 7, suggested, bought_on: boughtOn };
    server = [...server, item];
    return item;
  });
  jest.mocked(putFridgeItems).mockImplementation(async ({ householdId, foods }) => Promise.all(foods.map(async (one) =>
    ({ shoppingItemId: null, outcome: 'PUT' as const, item: await jest.mocked(addFridgeItem).getMockImplementation()!({ householdId, ...one }, '') }))));
  jest.mocked(updateFridgeItem).mockImplementation(async ({ itemId, version, title, place: where, useBy, suggested, boughtOn }) => {
    const item = { ...food(itemId, title, where, null, version + 1), use_by: useBy, days_left: useBy === null ? null : 7, suggested, bought_on: boughtOn };
    server = server.map((entry) => (entry.id === itemId ? item : entry));
    return item;
  });
  jest.mocked(finishFridgeItem).mockImplementation(async ({ itemId, buyAgain }) => {
    server = server.filter((entry) => entry.id !== itemId);
    return buyAgain ? 'ADDED' : null;
  });
});
afterEach(() => { jest.restoreAllMocks(); });
const shown = async (count = 4) => { await screen.findByRole('header', { name: `냉장고에 있는 것 ${count}개` }); };

test('what the household has, with where and until when; what is near or past its date is marked and apart', async () => {
  let answer!: () => void;
  jest.mocked(getFridge).mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve(server); }));
  await render(view());
  expect(screen.getByText('냉장고를 불러오고 있어요.')).toBeTruthy();
  await act(async () => { answer(); });
  await shown();
  expect(jest.mocked(getFridge).mock.calls).toEqual([['home']]);
  expect(rows()).toEqual(['요구르트', '우유', '만두', '쌀']);
  // S24-K-A: apart by how soon they should be eaten, each part with its number.
  expect(headings()).toEqual(['날짜가 지났어요 1개', '먼저 드세요 1개', '아직 넉넉해요 1개', '날짜가 없어요 1개']);
  // The mark is read with the name and has its own color; the words of the line stay quiet.
  expect(button(`요구르트, 2일 지남, 냉장 · ${day(-2)}`)).toBeTruthy();
  expect(button(milkRow)).toBeTruthy();
  expect(button(`만두, 냉동 · ${day(40)} · D-40`)).toBeTruthy();
  expect(button('쌀, 실온')).toBeTruthy();
  const style = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style);
  expect(style('2일 지남')).toMatchObject({ color: colors.surface, backgroundColor: colors.danger });
  expect(style('D-3')).toMatchObject({ color: colors.warnText, backgroundColor: colors.warn });
  expect(style(`냉장 · ${day(-2)}`).color).toBe(colors.muted);
  // The place and date are asked only once there is something to put in.
  expect(screen.queryByRole('radio')).toBeNull();
});

test('one place can be looked at when there are several; with one left there is nothing to choose', async () => {
  await render(view());
  await shown();
  expect(button('전체 칸 보기').props.accessibilityState).toMatchObject({ selected: true });
  await fireEvent.press(button('냉장 2개만 보기'));
  expect(rows()).toEqual(['요구르트', '우유']);
  expect(headings()).toEqual(['날짜가 지났어요 1개', '먼저 드세요 1개']);
  expect(button('냉장 2개만 보기').props.accessibilityState).toMatchObject({ selected: true });
  await fireEvent.press(button('냉동 1개만 보기'));
  expect(rows()).toEqual(['만두']);
  // The last thing of that place is finished: everything shows again.
  await fireEvent.press(button('다 먹었어요: 만두'));
  await fireEvent.press(button('만두 적지 않기'));
  await shown(3);
  expect(rows()).toEqual(['요구르트', '우유', '쌀']);
  await fireEvent.press(button('실온 1개만 보기'));
  await fireEvent.press(button('전체 칸 보기'));
  expect(rows()).toHaveLength(3);
  server = [milk];
  await screen.rerender(view(1));
  await shown(1);
  expect(maybe('전체 칸 보기')).toBeNull();
  expect(rows()).toEqual(['우유']);
});

test('a name is enough to put something in; the place stays for the next one and the date does not', async () => {
  server = [];
  await render(view());
  expect(await screen.findByText('아직 적은 것이 없어요. 위에 적거나, 장보기의 산 것에서 넣어 주세요.')).toBeTruthy();
  expect(button('냉장고에 넣기').props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.changeText(field(), ' 두부 ');
  expect(place('🧊 냉장').props.accessibilityState).toMatchObject({ checked: true });
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(1);
  expect(jest.mocked(addFridgeItem).mock.calls).toEqual([[{ householdId: 'home', title: '두부', place: 'FRIDGE', useBy: null, suggested: false, boughtOn: null }, 'request-1']]);
  expect(said()).toEqual(['냉장고에 넣었어요: 두부']);
  expect(field().props.value).toBe('');
  expect(rows()).toEqual(['두부']);
  await waitFor(() => expect(getFridge).toHaveBeenCalledTimes(2));

  // Another place and a date, picked from the quick ones.
  await fireEvent.changeText(field(), '만두');
  expect(said()).toEqual([]);
  await fireEvent.press(place('❄️ 냉동'));
  await fireEvent.press(button('소비기한 넣기'));
  await fireEvent.press(button('소비기한: 일주일 뒤'));
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(2);
  expect(jest.mocked(addFridgeItem).mock.calls[1]).toEqual([{ householdId: 'home', title: '만두', place: 'FREEZER', useBy: addDays(today, 7), suggested: false, boughtOn: null }, 'request-2']);
  // What has a date comes first.
  expect(rows()).toEqual(['만두', '두부']);
  await fireEvent.changeText(field(), '얼음');
  expect(place('❄️ 냉동').props.accessibilityState).toMatchObject({ checked: true });
  expect(screen.queryByLabelText(/^소비기한 \(선택/)).toBeNull();
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(3);
  expect(jest.mocked(addFridgeItem).mock.calls[2]).toEqual([{ householdId: 'home', title: '얼음', place: 'FREEZER', useBy: null, suggested: false, boughtOn: null }, 'request-3']);
  // The same thing again is another one, not the last request once more.
  await fireEvent.changeText(field(), '얼음');
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(4);
  expect(jest.mocked(addFridgeItem).mock.calls[3]).toEqual([{ householdId: 'home', title: '얼음', place: 'FREEZER', useBy: null, suggested: false, boughtOn: null }, 'request-4']);
});

test('what is put in shows although another place was being looked at; a date that is none is said and nothing is sent', async () => {
  await render(view());
  await shown();
  await fireEvent.press(button('냉동 1개만 보기'));
  await fireEvent.changeText(field(), '두부');
  await fireEvent.press(button('소비기한 넣기'));
  await fireEvent.changeText(screen.getByLabelText(/^소비기한 \(선택/), '내일');
  await fireEvent.press(button('냉장고에 넣기'));
  expect(alerts()).toEqual(['소비기한은 2026-12-31처럼 적어 주세요.']);
  expect(addFridgeItem).not.toHaveBeenCalled();
  await fireEvent.press(button('소비기한 지우기'));
  expect(alerts()).toEqual([]);
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(5);
  expect(rows()).toEqual(['요구르트', '우유', '만두', '쌀', '두부']);
});

test('S24-R a round mark at the end of a row is what it was eaten by, and thrown away by past its date; the screen says what they mean', async () => {
  server = [yogurt, milk];
  const view1 = await render(view());
  await shown(2);
  const marksOf = (title: string) => within(button(`다 먹었어요: ${title}`).parent!).getAllByRole('button')
    .map((node) => [node.props.accessibilityLabel, within(node).getByText(/./, { includeHiddenElements: true }).props.children]);
  expect(marksOf('요구르트')).toEqual([['다 먹었어요: 요구르트', '✓'], ['버렸어요: 요구르트', '🗑️']]);
  expect(marksOf('우유')).toEqual([['다 먹었어요: 우유', '✓']]);
  expect(screen.getByText('소비기한이 가까운 것부터 보여요. 줄을 누르면 고치고, 다 먹었으면 ✓, 버렸으면 🗑️를 눌러 주세요.')).toBeTruthy();
  // They stand beside the row.
  const pair = button('다 먹었어요: 요구르트').parent!;
  for (const line of [pair, pair.parent!]) expect(StyleSheet.flatten(line.props.style)).toMatchObject({ flexDirection: 'row' });
  // The one whose question is open is marked, and the question says which it was.
  const on = () => ['다 먹었어요: 요구르트', '버렸어요: 요구르트', '다 먹었어요: 우유'].map((name) => button(name).props.accessibilityState.selected);
  expect(on()).toEqual([false, false, false]);
  await fireEvent.press(button('버렸어요: 요구르트'));
  expect(on()).toEqual([false, true, false]);
  expect(within(screen.getByLabelText('요구르트 버렸어요')).getByText('버렸어요. 장보기에 다시 적을까요?')).toBeTruthy();
  await fireEvent.press(button('다 먹었어요: 요구르트'));
  expect(on()).toEqual([true, false, false]);
  expect(within(screen.getByLabelText('요구르트 다 먹었어요')).getByText('다 먹었어요. 장보기에 다시 적을까요?')).toBeTruthy();
  await view1.unmount();
  // With nothing past its date there is no such mark to explain.
  server = [milk];
  await render(view());
  await shown(1);
  expect(screen.getByText('소비기한이 가까운 것부터 보여요. 줄을 누르면 고치고, 다 먹었으면 ✓를 눌러 주세요.')).toBeTruthy();
});

test('finishing asks whether to buy it again; either answer takes it out, and it can be left as it was', async () => {
  await render(view());
  await shown();
  await fireEvent.press(button('다 먹었어요: 우유'));
  expect(screen.getByText('다 먹었어요. 장보기에 다시 적을까요?')).toBeTruthy();
  expect(finishFridgeItem).not.toHaveBeenCalled();
  await fireEvent.press(button('우유 다 먹었어요 취소'));
  expect(screen.queryByText('다 먹었어요. 장보기에 다시 적을까요?')).toBeNull();
  expect(rows()).toContain('우유');
  // Pressing the row's button again closes the question too, and one row is asked about at a time.
  await fireEvent.press(button('다 먹었어요: 우유'));
  await fireEvent.press(button('다 먹었어요: 우유'));
  expect(screen.queryByText('다 먹었어요. 장보기에 다시 적을까요?')).toBeNull();
  await fireEvent.press(button('다 먹었어요: 쌀'));
  await fireEvent.press(button('다 먹었어요: 우유'));
  expect(screen.getAllByText('다 먹었어요. 장보기에 다시 적을까요?')).toHaveLength(1);
  await fireEvent.press(button('우유 장보기에 적기'));
  await shown(3);
  expect(jest.mocked(finishFridgeItem).mock.calls).toEqual([[{ householdId: 'home', itemId: 'f2', buyAgain: true, thrownAway: false }, 'request-1']]);
  expect(said()).toEqual(['냉장고에서 뺐어요: 우유. 장보기에 적었어요.']);
  expect(rows()).toEqual(['요구르트', '만두', '쌀']);

  jest.mocked(finishFridgeItem).mockResolvedValueOnce('ALREADY');
  await fireEvent.press(button('다 먹었어요: 쌀'));
  await fireEvent.press(button('쌀 장보기에 적기'));
  await waitFor(() => expect(said()).toEqual(['냉장고에서 뺐어요: 쌀. 이미 살 것에 있어요.']));
  await fireEvent.press(button('다 먹었어요: 요구르트'));
  await fireEvent.press(button('요구르트 적지 않기'));
  await waitFor(() => expect(said()).toEqual(['냉장고에서 뺐어요: 요구르트']));
  expect(jest.mocked(finishFridgeItem).mock.calls.at(-1)).toEqual([{ householdId: 'home', itemId: 'f1', buyAgain: false, thrownAway: false }, 'request-3']);
});

test('pressing a row corrects it: the version shown is sent, and it can be taken out from there', async () => {
  await render(view());
  await shown();
  await fireEvent.press(button(milkRow));
  const form = () => within(screen.getByLabelText('우유 고치기'));
  expect(form().getByLabelText('이름').props.value).toBe('우유');
  expect(form().getByLabelText(/^소비기한 \(선택/).props.value).toBe(addDays(today, 3));
  await fireEvent.changeText(form().getByLabelText('이름'), ' ');
  await fireEvent.press(form().getByRole('button', { name: '저장' }));
  expect(alerts()).toEqual(['이름을 적어 주세요.']);
  expect(updateFridgeItem).not.toHaveBeenCalled();
  await fireEvent.changeText(form().getByLabelText('이름'), '우유 한 팩');
  await fireEvent.press(form().getByRole('radio', { name: '❄️ 냉동' }));
  await fireEvent.press(form().getByRole('button', { name: '소비기한 지우기' }));
  await fireEvent.press(form().getByRole('button', { name: '저장' }));
  await waitFor(() => expect(said()).toEqual(['고쳤어요: 우유 한 팩']));
  expect(jest.mocked(updateFridgeItem).mock.calls).toEqual([
    [{ householdId: 'home', itemId: 'f2', version: 2, recommended: null, title: '우유 한 팩', place: 'FREEZER', useBy: null, suggested: false, boughtOn: null }, 'request-1']]);
  expect(screen.queryByLabelText('우유 고치기')).toBeNull();
  // Without a date it goes to those that have none.
  expect(rows()).toEqual(['요구르트', '만두', '우유 한 팩', '쌀']);

  await fireEvent.press(button('쌀, 실온'));
  await fireEvent.press(button('쌀 고치기 취소'));
  expect(screen.queryByLabelText('쌀 고치기')).toBeNull();
  await fireEvent.press(button('쌀, 실온'));
  await fireEvent.press(button('쌀 냉장고에서 지우기'));
  await waitFor(() => expect(said()).toEqual(['냉장고에서 뺐어요: 쌀']));
  expect(jest.mocked(finishFridgeItem).mock.calls).toEqual([[{ householdId: 'home', itemId: 'f4', buyAgain: false, thrownAway: false }, 'request-2']]);
});

test('a refusal is said under its row and what was typed stays; the next press sends what is shown now', async () => {
  await render(view());
  await shown();
  await fireEvent.press(button(milkRow));
  await fireEvent.changeText(screen.getByLabelText('이름'), '두유');
  // Failed on the way: the same request again.
  jest.mocked(updateFridgeItem).mockRejectedValueOnce(offline());
  await fireEvent.press(button('저장'));
  await waitFor(() => expect(alerts()).toEqual([offlineText]));
  expect(getFridge).toHaveBeenCalledTimes(1);
  // Someone else was first: the list is read again, the form keeps what was typed and a new request goes with the version read.
  server = server.map((item) => (item.id === 'f2' ? { ...item, version: 5 } : item));
  jest.mocked(updateFridgeItem).mockRejectedValueOnce({ code: 'PT409', message: 'FRIDGE_ITEM_CHANGED' });
  await fireEvent.press(button('저장'));
  await waitFor(() => expect(alerts()).toEqual(['다른 가족이 먼저 고쳤어요. 바뀐 내용을 확인하고 다시 저장해 주세요.']));
  await waitFor(() => expect(getFridge).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText('이름').props.value).toBe('두유');
  await fireEvent.press(button('저장'));
  await waitFor(() => expect(said()).toEqual(['고쳤어요: 두유']));
  expect(jest.mocked(updateFridgeItem).mock.calls.map(([input, request]) => [input.version, request])).toEqual([[2, 'request-1'], [2, 'request-1'], [5, 'request-2']]);

  // Finished by someone else meanwhile: the row is gone, so the reason is said above the list.
  await fireEvent.press(button('다 먹었어요: 쌀'));
  server = server.filter((item) => item.id !== 'f4');
  jest.mocked(finishFridgeItem).mockRejectedValueOnce({ code: 'PT404', message: 'NOT_FOUND' });
  await fireEvent.press(button('쌀 장보기에 적기'));
  await shown(3);
  expect(alerts()).toEqual(['이미 없어진 것이에요. 다른 가족이 먼저 뺐을 수 있어요.']);
  // The shopping list is full: the question stays, to be answered without it.
  jest.mocked(finishFridgeItem).mockRejectedValueOnce({ code: 'PT409', message: 'LIST_FULL' });
  await fireEvent.press(button('다 먹었어요: 만두'));
  expect(alerts()).toEqual([]);
  await fireEvent.press(button('만두 장보기에 적기'));
  await waitFor(() => expect(alerts()).toEqual(["살 것이 100개라 더 적을 수 없어요. '적지 않기'로 빼거나 장보기를 먼저 정리해 주세요."]));
  await fireEvent.press(button('만두 적지 않기'));
  await shown(2);
});

test('while a command is on its way nothing else is sent, and what is typed meanwhile stays', async () => {
  await render(view());
  await shown();
  let answer!: (item: FridgeItem) => void;
  jest.mocked(addFridgeItem).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
  await fireEvent.changeText(field(), '두부');
  await fireEvent.press(button('냉장고에 넣기'));
  expect(button('다 먹었어요: 우유').props.accessibilityState).toMatchObject({ disabled: true });
  expect(button('쌀, 실온').props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.changeText(field(), '김치');
  await act(async () => { answer(food('n9', '두부', 'FRIDGE', null)); });
  expect(field().props.value).toBe('김치');
  expect(addFridgeItem).toHaveBeenCalledTimes(1);
  expect(button('다 먹었어요: 우유').props.accessibilityState).toMatchObject({ disabled: false });
});

test('a fridge that cannot be read says why and can be asked for again; shown again it is read again', async () => {
  jest.mocked(getFridge).mockRejectedValueOnce({ code: 'PGRST202', message: 'no function' });
  await render(view());
  expect(await screen.findByText('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.')).toBeTruthy();
  expect(screen.queryByLabelText('냉장고에 넣을 것 적기')).toBeNull();
  await fireEvent.press(button('냉장고 다시 불러오기'));
  await shown();
  server = [milk];
  await screen.rerender(view(1));
  await shown(1);
  await screen.rerender(view(1, 'other'));
  await waitFor(() => expect(jest.mocked(getFridge).mock.calls.at(-1)).toEqual(['other']));
});

test('S24-J-A a vegetable comes with a recommended date, which follows the name and can be changed or left out', async () => {
  await render(view());
  await shown();
  expect(screen.getByText(/^소비기한이 가까운 것부터 보여요\. /)).toBeTruthy();
  const best = (days: number) => screen.queryByText(`권장 날짜는 ${formatDay(addDays(today, days), today)}까지예요. 포장에 적힌 날짜가 있으면 그 날짜로 바꿔 주세요.`);
  await fireEvent.changeText(field(), '시금치');
  expect(best(3)).toBeTruthy();
  // Another name, another date; a name that says nothing, none.
  await fireEvent.changeText(field(), '당근');
  expect(best(14)).toBeTruthy();
  await fireEvent.changeText(field(), '당근케이크');
  expect(screen.queryByText(/^권장 날짜는/)).toBeNull();
  expect(button('소비기한 넣기')).toBeTruthy();
  await fireEvent.changeText(field(), '시금치');
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(5);
  expect(jest.mocked(addFridgeItem).mock.calls).toEqual([[{ householdId: 'home', title: '시금치', place: 'FRIDGE', useBy: addDays(today, 3), suggested: true, boughtOn: today }, 'request-1']]);
  expect(said()).toEqual(['냉장고에 넣었어요: 시금치']);
  expect(button(`시금치, 냉장 · 권장 ${formatDay(addDays(today, 3), today)}까지 · D-7`)).toBeTruthy();
  expect(screen.getByText(/^소비기한이나 권장 날짜가 가까운 것부터 보여요\. /)).toBeTruthy();

  // Left out it is offered again; taken again it is the recommended one.
  await fireEvent.changeText(field(), '당근');
  await fireEvent.press(button('권장 날짜 빼기'));
  expect(best(14)).toBeNull();
  await fireEvent.press(button(`권장 날짜 넣기: ${formatDay(addDays(today, 14), today)}까지`));
  expect(best(14)).toBeTruthy();
  await fireEvent.press(button('권장 날짜 빼기'));
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(6);
  expect(jest.mocked(addFridgeItem).mock.calls[1][0]).toMatchObject({ title: '당근', useBy: null, suggested: false });
  // Changed for the printed one it is the person's own.
  await fireEvent.changeText(field(), '당근');
  await fireEvent.press(button('소비기한 바꾸기'));
  expect(button('소비기한: 권장 14일').props.accessibilityState).toMatchObject({ selected: true });
  await fireEvent.press(button('소비기한: 일주일 뒤'));
  await fireEvent.changeText(field(), '세척 당근');
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(7);
  expect(jest.mocked(addFridgeItem).mock.calls[2][0]).toMatchObject({ title: '세척 당근', useBy: addDays(today, 7), suggested: false });
});

test('S24-J-A a server that cannot keep a recommended date is said to have left it out', async () => {
  await render(view());
  await shown();
  jest.mocked(addFridgeItem).mockResolvedValueOnce(food('n9', '시금치', 'FRIDGE', null));
  await fireEvent.changeText(field(), '시금치');
  await fireEvent.press(button('냉장고에 넣기'));
  await waitFor(() => expect(said()).toEqual(['냉장고에 넣었어요: 시금치. 권장 날짜는 서버를 업데이트한 뒤부터 저장돼요.']));
});

test('S24-J-A correcting what has a recommended date: it stays where it is and goes when it is moved', async () => {
  server = [{ ...food('f7', '시금치', 'FRIDGE', 2), suggested: true, days_kept: 1 }, { ...rice, days_kept: 4 }];
  await render(view());
  await shown(2);
  expect(button('쌀, 실온 · 넣은 지 4일')).toBeTruthy();
  await fireEvent.press(button(`시금치, 권장 D-2, 냉장 · ${day(2)}`));
  expect(screen.getByText(new RegExp(`^권장 날짜는 ${formatDay(addDays(today, 2), today).replace(/[()]/g, '\\$&')}까지예요`))).toBeTruthy();
  await fireEvent.press(place('❄️ 냉동'));
  expect(screen.queryByText(/^권장 날짜는/)).toBeNull();
  await fireEvent.press(button('저장'));
  await waitFor(() => expect(said()).toEqual(['고쳤어요: 시금치']));
  expect(jest.mocked(updateFridgeItem).mock.calls[0][0]).toMatchObject({ itemId: 'f7', recommended: addDays(today, 2), place: 'FREEZER', useBy: null });
});

test('S24-J-B a receipt is offered where there is a way to it, while nothing is being written', async () => {
  const onReadReceipt = jest.fn();
  await render(view());
  await screen.findByLabelText('냉장고에 있는 것');
  expect(maybe('영수증으로 채우기')).toBeNull();
  await screen.rerender(wrap(<FridgeView householdId="home" onReadReceipt={onReadReceipt} />));
  await fireEvent.press(button('영수증으로 채우기'));
  expect(onReadReceipt).toHaveBeenCalledTimes(1);
  await fireEvent.changeText(field(), '두부');
  expect(maybe('영수증으로 채우기')).toBeNull();
});

test('S24-K-A what is past its date can be said to be thrown away; a recommended date that has passed asks to look first', async () => {
  const spinach: FridgeItem = { ...food('f7', '시금치', 'FRIDGE', -5), suggested: true };
  server = [spinach, yogurt, milk];
  await render(view());
  await shown(3);
  // By date the spinach is first; by what is known, what is past a printed date is.
  expect(headings()).toEqual(['날짜가 지났어요 1개', '먼저 드세요 2개']);
  expect(rows()).toEqual(['요구르트', '시금치', '우유']);
  expect(button('시금치, 권장 날짜 5일 지남, 냉장 · 상태를 확인하세요')).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByText('권장 날짜 5일 지남').props.style)).toMatchObject({ color: colors.warnText, backgroundColor: colors.warn });
  // Offered only where a date is behind.
  expect(['요구르트', '시금치', '우유'].map((title) => !!maybe(`버렸어요: ${title}`))).toEqual([true, true, false]);

  await fireEvent.press(button('버렸어요: 요구르트'));
  expect(within(screen.getByLabelText('요구르트 버렸어요')).getByText('버렸어요. 장보기에 다시 적을까요?')).toBeTruthy();
  expect(finishFridgeItem).not.toHaveBeenCalled();
  // The other answer asks the same under its own name, one at a time; pressed again it closes.
  await fireEvent.press(button('다 먹었어요: 요구르트'));
  expect(screen.queryByLabelText('요구르트 버렸어요')).toBeNull();
  expect(screen.getByLabelText('요구르트 다 먹었어요')).toBeTruthy();
  await fireEvent.press(button('버렸어요: 요구르트'));
  await fireEvent.press(button('요구르트 버렸어요 취소'));
  expect(screen.queryByText('버렸어요. 장보기에 다시 적을까요?')).toBeNull();
  await fireEvent.press(button('버렸어요: 요구르트'));
  await fireEvent.press(button('버렸어요: 요구르트'));
  expect(screen.queryByText('버렸어요. 장보기에 다시 적을까요?')).toBeNull();

  await fireEvent.press(button('버렸어요: 요구르트'));
  await fireEvent.press(button('요구르트 장보기에 적기'));
  await shown(2);
  expect(jest.mocked(finishFridgeItem).mock.calls).toEqual([[{ householdId: 'home', itemId: 'f1', buyAgain: true, thrownAway: true }, 'request-1']]);
  expect(said()).toEqual(['냉장고에서 뺐어요: 요구르트. 장보기에 적었어요.']);
  expect(headings()).toEqual(['먼저 드세요 2개']);
  await fireEvent.press(button('버렸어요: 시금치'));
  await fireEvent.press(button('시금치 적지 않기'));
  await shown(1);
  expect(jest.mocked(finishFridgeItem).mock.calls.at(-1)).toEqual([{ householdId: 'home', itemId: 'f7', buyAgain: false, thrownAway: true }, 'request-2']);
});

test('S24-K-A what is being typed stays when someone else gives the food another date and it comes under another heading', async () => {
  await render(view());
  await shown();
  await fireEvent.press(button(milkRow));
  await fireEvent.changeText(screen.getByLabelText('이름'), '두유');
  server = server.map((item) => (item.id === 'f2' ? { ...item, use_by: addDays(today, 30), days_left: 30, version: 3 } : item));
  await screen.rerender(view(1));
  await waitFor(() => expect(headings()).toEqual(['날짜가 지났어요 1개', '아직 넉넉해요 2개', '날짜가 없어요 1개']));
  expect(screen.getByLabelText('이름').props.value).toBe('두유');
});

/** The answers to '언제 샀어요?', the chosen one in brackets; null when it is not asked. */
const bought = () => {
  const group = screen.queryByLabelText('언제 샀어요?');
  return group ? within(group).getAllByRole('radio').map(({ props }) => (props.accessibilityState.checked ? `[${props.accessibilityLabel}]` : props.accessibilityLabel)) : null;
};

test('S24-K-B a vegetable is asked when it was bought, today unless said otherwise, and its date is counted from then', async () => {
  await render(view());
  await shown();
  await fireEvent.changeText(field(), '두부');
  expect(bought()).toBeNull();
  await fireEvent.changeText(field(), '시금치');
  expect(bought()).toEqual(['[오늘]', '어제', '2~3일 전', '일주일 전', '모르겠어요']);
  await fireEvent.press(place('2~3일 전'));
  expect(bought()).toEqual(['오늘', '어제', '[2~3일 전]', '일주일 전', '모르겠어요']);
  expect(screen.getByText('권장 날짜는 오늘까지예요. 포장에 적힌 날짜가 있으면 그 날짜로 바꿔 주세요.')).toBeTruthy();
  // Bought a week ago it is not fresh from today: the day has passed, and is said to have.
  await fireEvent.press(place('일주일 전'));
  expect(screen.getByText(`권장 날짜는 ${formatDay(addDays(today, -4), today)}까지였어요. 상태를 확인하고 드세요.`)).toBeTruthy();
  // In the freezer the day changes nothing.
  await fireEvent.press(place('❄️ 냉동'));
  expect(bought()).toBeNull();
  await fireEvent.press(place('🧊 냉장'));
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(5);
  // The next thing starts as bought today; nobody knows: no date is made up.
  await fireEvent.changeText(field(), '당근');
  expect(bought()?.[0]).toBe('[오늘]');
  expect(screen.queryByText('산 날을 고르면 권장 날짜를 넣어 드려요. 모르면 넣지 않아요.')).toBeNull();
  await fireEvent.press(place('모르겠어요'));
  expect(screen.queryByText(/^권장 날짜는/)).toBeNull();
  expect(screen.getByText('산 날을 고르면 권장 날짜를 넣어 드려요. 모르면 넣지 않아요.')).toBeTruthy();
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(6);
  // Another name for something that is not asked leaves out the day that was said for the one before.
  await fireEvent.changeText(field(), '시금치');
  await fireEvent.press(place('어제'));
  await fireEvent.changeText(field(), '시금치국');
  await fireEvent.press(button('냉장고에 넣기'));
  await shown(7);
  // A name wiped out was not put in: what is written next starts as bought today as well.
  await fireEvent.changeText(field(), '시금치');
  await fireEvent.press(place('일주일 전'));
  await fireEvent.changeText(field(), '');
  await fireEvent.changeText(field(), '상추');
  expect(bought()?.[0]).toBe('[오늘]');
  expect(jest.mocked(addFridgeItem).mock.calls.map(([{ title, useBy, suggested, boughtOn }]) => [title, useBy, suggested, boughtOn])).toEqual([
    ['시금치', addDays(today, -4), true, addDays(today, -7)], ['당근', null, false, null], ['시금치국', null, false, null]]);
});

test('S24-K-B what went in without a date is given the day later, and with it a recommended date', async () => {
  const spinach: FridgeItem = { ...food('f7', '시금치', 'FRIDGE', null), days_kept: 4 };
  server = [milk, rice, spinach];
  await render(view());
  await shown(3);
  const hint = '채소와 과일은 눌러서 산 날을 고르면 권장 날짜를 넣어 드려요.';
  expect(screen.getByText(hint)).toBeTruthy();
  const row = '시금치, 냉장 · 넣은 지 4일 · 산 날 모름';
  await fireEvent.press(button(row));
  expect(bought()).toEqual(['오늘', '어제', '2~3일 전', '일주일 전', '[모르겠어요]']);
  // A server that cannot keep it: said, and the row is as it was.
  jest.mocked(updateFridgeItem).mockResolvedValueOnce({ ...spinach, version: 2 });
  await fireEvent.press(place('어제'));
  await fireEvent.press(button('저장'));
  await waitFor(() => expect(said()).toEqual(['고쳤어요: 시금치. 권장 날짜는 서버를 업데이트한 뒤부터 저장돼요.']));
  await fireEvent.press(button(row));
  await fireEvent.press(place('어제'));
  expect(screen.getByText(`권장 날짜는 ${formatDay(addDays(today, 2), today)}까지예요. 포장에 적힌 날짜가 있으면 그 날짜로 바꿔 주세요.`)).toBeTruthy();
  await fireEvent.press(button('저장'));
  await waitFor(() => expect(said()).toEqual(['고쳤어요: 시금치']));
  expect(jest.mocked(updateFridgeItem).mock.calls.at(-1)![0]).toMatchObject({ itemId: 'f7', recommended: null, useBy: addDays(today, 2), suggested: true, boughtOn: addDays(today, -1) });
  expect(screen.queryByText(hint)).toBeNull();
  expect(headings()).toEqual(['먼저 드세요 1개', '아직 넉넉해요 1개', '날짜가 없어요 1개']);
});

test('S24-K-B a day known before stays among the answers, and the person\'s own date is not touched by another', async () => {
  const long = addDays(today, -5);
  server = [{ ...food('f7', '당근', 'FRIDGE', 9), suggested: true, bought_on: long }, { ...food('f8', '콩나물', 'FRIDGE', 5), bought_on: today }, rice];
  await render(view());
  await shown(3);
  // Without an undated vegetable there is nothing to say of the day.
  expect(screen.queryByText(/산 날을 고르면/)).toBeNull();
  await fireEvent.press(button(`당근, 냉장 · 권장 ${day(9)} · D-9`));
  const known = formatDay(long, today);
  expect(bought()).toEqual(['오늘', '어제', '2~3일 전', '일주일 전', `[${known}]`, '모르겠어요']);
  await fireEvent.press(place('오늘'));
  expect(screen.getByText(new RegExp(`^권장 날짜는 ${formatDay(addDays(today, 14), today).replace(/[()]/g, '\\$&')}까지예요`))).toBeTruthy();
  await fireEvent.press(place(known));
  await fireEvent.press(button('저장'));
  await waitFor(() => expect(said()).toEqual(['고쳤어요: 당근']));
  expect(jest.mocked(updateFridgeItem).mock.calls[0][0]).toMatchObject({ useBy: addDays(today, 9), suggested: true, boughtOn: long });
  await fireEvent.press(button(`콩나물, 냉장 · ${day(5)} · D-5`));
  await fireEvent.press(place('어제'));
  await fireEvent.press(button('저장'));
  await waitFor(() => expect(said()).toEqual(['고쳤어요: 콩나물']));
  expect(jest.mocked(updateFridgeItem).mock.calls[1][0]).toMatchObject({ useBy: addDays(today, 5), suggested: false, boughtOn: addDays(today, -1) });
});

test('S24-N food that is not past its date can be said to be thrown away from its form; taking it out from there says nothing of the kind', async () => {
  await render(view());
  await shown();
  await fireEvent.press(button(milkRow));
  await fireEvent.press(button('버렸어요: 우유'));
  // Asked in the form, where the button was: closing the form would move the question off the screen.
  const question = () => within(screen.getByLabelText('우유 고치기')).queryByLabelText('우유 버렸어요');
  expect(within(question()!).getByText('버렸어요. 장보기에 다시 적을까요?')).toBeTruthy();
  expect(maybe('버렸어요: 우유')).toBeNull();
  await fireEvent.press(button('우유 버렸어요 취소'));
  expect(question()).toBeNull();
  expect(screen.getByLabelText('우유 고치기')).toBeTruthy();
  await fireEvent.press(button('버렸어요: 우유'));
  // Another row opens as usual, and what was asked of the first is not asked when it is opened again.
  await fireEvent.press(button('쌀, 실온'));
  expect(maybe('버렸어요: 쌀')).toBeTruthy();
  await fireEvent.press(button(milkRow));
  expect(question()).toBeNull();
  // A failure to save is not about throwing it away.
  jest.mocked(updateFridgeItem).mockRejectedValueOnce(offline());
  await fireEvent.press(button('저장'));
  await waitFor(() => expect(alerts()).toEqual([offlineText]));
  await fireEvent.press(button('버렸어요: 우유'));
  expect(alerts()).toEqual([]);
  await fireEvent.press(button('우유 적지 않기'));
  await shown(3);
  expect(said()).toEqual(['냉장고에서 뺐어요: 우유']);
  await fireEvent.press(button('쌀, 실온'));
  await fireEvent.press(button('쌀 냉장고에서 지우기'));
  await shown(2);
  // Past its date the row offers it, so the form does not say it twice.
  await fireEvent.press(button(/^요구르트, /));
  expect(screen.getAllByRole('button', { name: '버렸어요: 요구르트' })).toHaveLength(1);
  await fireEvent.press(button('다 먹었어요: 요구르트'));
  await fireEvent.press(button('요구르트 장보기에 적기'));
  await shown(1);
  expect(jest.mocked(finishFridgeItem).mock.calls.map(([input]) => [input.itemId, input.buyAgain, input.thrownAway]))
    .toEqual([['f2', false, true], ['f4', false, false], ['f1', true, false]]);
});

test('S24-N what was thrown away can be looked back on where there is a way to it, also when the fridge is empty', async () => {
  const onReview = jest.fn();
  server = [];
  await render(view());
  await screen.findByText(/^아직 적은 것이 없어요/);
  expect(maybe('버린 음식 돌아보기')).toBeNull();
  await screen.rerender(wrap(<FridgeView householdId="home" onReview={onReview} />));
  await fireEvent.press(button('버린 음식 돌아보기'));
  expect(onReview).toHaveBeenCalledTimes(1);
});

test('S24-P a row shows the food by its name and not by its place; a corrected name changes the picture', async () => {
  const hidden = { includeHiddenElements: true };
  await render(view());
  await shown();
  const row = (name: RegExp) => within(button(name));
  expect(row(/^요구르트, /).getByTestId('food-yogurt', hidden)).toBeTruthy();
  for (const [name, emoji] of [[/^우유, /, '🥛'], [/^만두, /, '🥟'], [/^쌀, /, '🌾']] as const) expect(row(name).getByText(emoji, hidden)).toBeTruthy();
  const form = () => within(screen.getByLabelText('우유 고치기'));
  await fireEvent.press(button(milkRow));
  await fireEvent.changeText(form().getByLabelText('이름'), '시금치');
  await fireEvent.press(form().getByRole('button', { name: '저장' }));
  await waitFor(() => expect(row(/^시금치, /).getByTestId('food-spinach', hidden)).toBeTruthy());
  expect(screen.queryByText('🥛', hidden)).toBeNull();
});

test('S24-O what can be cooked is offered beside the list where there is a way to it, and not for an empty fridge', async () => {
  const onCook = jest.fn();
  await render(view());
  await shown();
  expect(maybe('있는 것으로 해먹을 요리 보기')).toBeNull();
  await screen.rerender(wrap(<FridgeView householdId="home" onCook={onCook} />));
  await fireEvent.press(button('있는 것으로 해먹을 요리 보기'));
  expect(onCook).toHaveBeenCalledTimes(1);
  server = [];
  await screen.rerender(wrap(<FridgeView householdId="home" refreshSignal={1} onCook={onCook} />));
  await screen.findByText(/^아직 적은 것이 없어요/);
  expect(maybe('있는 것으로 해먹을 요리 보기')).toBeNull();
});

const question = (name: string) => screen.queryByLabelText(name);
/** What is asked about, as a screen reader says it. */
const asked = (name: string) => within(within(question(name)!).getByLabelText('나눠 적을 것')).getAllByLabelText(/./).map((node) => node.props.accessibilityLabel);
const ask = '여러 가지 나눠 적기';

test('S24-S several things written in one go are asked about with the place of each, and go in together', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(JSON.stringify([['치즈', 'FREEZER']]));
  await render(view());
  await shown();
  expect(field().props).toMatchObject({ placeholder: '예: 두부 김치 우유', maxLength: 200 });
  await fireEvent.changeText(field(), '우유');
  expect(question(ask)).toBeNull();
  await fireEvent.press(place('🥫 실온'));
  await fireEvent.changeText(field(), '우유 건전지 치즈 또띠아 시금치');
  // One place and date for all of them would say nothing: the question is there instead.
  expect(screen.queryAllByRole('radio')).toEqual([]);
  expect(asked(ask)).toEqual(['우유, 냉장', '건전지, 실온', '치즈, 냉동', '또띠아, 실온', '시금치, 냉장']);
  expect(within(question(ask)!).getByText('여러 가지로 보여요. 나눠 적을까요?').props.accessibilityLiveRegion).toBe('polite');
  expect(within(question(ask)!).queryByText(/소비기한/)).toBeNull();

  // A recommended date is for one of them only, also when that one is the first.
  await fireEvent.changeText(field(), '시금치 우유');
  expect(asked(ask)).toEqual(['시금치, 냉장', '우유, 냉장']);
  expect(within(question(ask)!).queryByText(/소비기한/)).toBeNull();
  await fireEvent.changeText(field(), '우유 건전지 치즈 또띠아 시금치');

  // The add button and the done key do not write them as one unseen; what they say goes when the line is changed.
  await fireEvent.press(button('냉장고에 넣기'));
  expect(alerts()).toEqual(['아래에서 나눠 적을지 골라 주세요.']);
  await fireEvent(field(), 'submitEditing');
  expect([addFridgeItem, putFridgeItems].map((command) => jest.mocked(command).mock.calls)).toEqual([[], []]);
  await fireEvent.changeText(field(), '우유 건전지 치즈 시금치');
  expect(alerts()).toEqual([]);

  jest.mocked(putFridgeItems).mockRejectedValueOnce(offline());
  await fireEvent.press(button('4개로 나눠 적기'));
  await waitFor(() => expect(alerts()).toEqual([offlineText]));
  expect(field().props.value).toBe('우유 건전지 치즈 시금치');
  await fireEvent.press(button('4개로 나눠 적기'));
  await shown(8);
  const none = { useBy: null, suggested: false, boughtOn: null };
  const sent = { householdId: 'home', foods: [
    { title: '우유', place: 'FRIDGE', ...none }, { title: '건전지', place: 'PANTRY', ...none }, { title: '치즈', place: 'FREEZER', ...none },
    { title: '시금치', place: 'FRIDGE', useBy: addDays(today, 3), suggested: true, boughtOn: today },
  ] };
  expect(jest.mocked(putFridgeItems).mock.calls).toEqual([[sent, 'request-1'], [sent, 'request-1']]);
  expect(addFridgeItem).not.toHaveBeenCalled();
  expect(said()).toEqual(['냉장고에 4개를 넣었어요: 우유, 건전지 외 2개']);
  expect(field().props.value).toBe('');
  expect(question(ask)).toBeNull();
  // The place chosen last stays for the next one.
  await fireEvent.changeText(field(), '쌀');
  expect(place('🥫 실온')).toBeChecked();
});

test('S24-S what looks like several may be one: it is written as one with the place and date it had', async () => {
  await render(view());
  await shown();
  await fireEvent.changeText(field(), '딸기');
  await fireEvent.press(place('❄️ 냉동'));
  await fireEvent.press(button('소비기한 넣기'));
  const until = addDays(today, 30);
  await fireEvent.changeText(screen.getByLabelText(/^소비기한 \(선택/), until);
  await fireEvent.changeText(field(), '딸기 우유');
  expect(asked(ask)).toEqual(['딸기, 냉장', '우유, 냉장']);
  // The date was given for what is written, so it would go on each, and that is said.
  expect(within(question(ask)!).getByText(`소비기한은 모두 ${formatDay(until, today)}까지로 넣어요. 다르면 넣은 뒤에 줄을 눌러 고쳐 주세요.`)).toBeTruthy();
  await fireEvent.press(button('하나로 적기'));
  await shown(5);
  expect(jest.mocked(addFridgeItem).mock.calls).toEqual([[{ householdId: 'home', title: '딸기 우유', place: 'FREEZER', useBy: until, suggested: false, boughtOn: null }, 'request-1']]);
  expect(putFridgeItems).not.toHaveBeenCalled();
  expect(said()).toEqual(['냉장고에 넣었어요: 딸기 우유']);
  expect(question(ask)).toBeNull();
});

test('S24-S what is put in shows although one of its places only was being looked at; what is typed meanwhile stays', async () => {
  await render(view());
  await shown();
  await fireEvent.press(button('냉장 2개만 보기'));
  let go!: () => void;
  const usual = jest.mocked(putFridgeItems).getMockImplementation()!;
  jest.mocked(putFridgeItems).mockImplementationOnce(async (...given) => { await new Promise<void>((resolve) => { go = resolve; }); return usual(...given); });
  await fireEvent.changeText(field(), '치즈 간장');
  await fireEvent.press(button('2개로 나눠 적기'));
  for (const name of ['2개로 나눠 적기', '하나로 적기']) expect(button(name)).toBeDisabled();
  await fireEvent.changeText(field(), '치즈 간장 두부');
  await act(async () => { go(); });
  await shown(6);
  expect(field().props.value).toBe('치즈 간장 두부');
  expect(rows()).toHaveLength(6);
  // All in the place being looked at: it stays.
  await fireEvent.changeText(field(), '두부 버터');
  await fireEvent.press(button('냉장 3개만 보기'));
  await fireEvent.press(button('2개로 나눠 적기'));
  await waitFor(() => expect(said()).toEqual(['냉장고에 2개를 넣었어요: 두부, 버터']));
  expect(rows()).toHaveLength(5);
});

test('S24-S what went in as one is parted from its form, where it is asked first', async () => {
  const joined: FridgeItem = { ...food('f5', '우유 건전지 시금치', 'FREEZER', null, 3), bought_on: addDays(today, -1) };
  server = [joined, milk];
  jest.mocked(splitFridgeItem).mockImplementation(async ({ item, foods }) => {
    const [first, ...others] = foods.map((one, index) => ({ ...food(index ? `n${index}` : item.id, one.title, one.place, null, index ? 1 : item.version + 1), use_by: one.useBy,
      days_left: one.useBy === null ? null : 2, suggested: one.suggested, bought_on: one.boughtOn }));
    server = [first, ...others, milk];
    return { parted: true, first, others };
  });
  await render(view());
  await shown(2);
  // One thing has nothing to part.
  await fireEvent.press(button(milkRow));
  expect(screen.queryByRole('button', { name: /나누기/ })).toBeNull();
  await fireEvent.press(button(/^우유 건전지 시금치, /));
  await fireEvent.press(button('3개로 나누기: 우유 건전지 시금치'));
  const name = '우유 건전지 시금치 나누기';
  expect(within(screen.getByLabelText('우유 건전지 시금치 고치기')).queryByLabelText(name)).toBeTruthy();
  expect(asked(name)).toEqual(['우유, 냉장', '건전지, 실온', '시금치, 냉장']);
  await fireEvent.press(button(`${name} 취소`));
  expect(question(name)).toBeNull();
  expect(splitFridgeItem).not.toHaveBeenCalled();

  await fireEvent.press(button('3개로 나누기: 우유 건전지 시금치'));
  jest.mocked(splitFridgeItem).mockRejectedValueOnce(offline());
  await fireEvent.press(button('3개로 나누기'));
  await waitFor(() => expect(alerts()).toEqual([offlineText]));
  expect(question(name)).toBeTruthy();
  await fireEvent.press(button('3개로 나누기'));
  await shown(4);
  const none = { useBy: null, suggested: false, boughtOn: null };
  // The day it was bought is that of each, where it matters: the recommended date is counted from it.
  const input = { householdId: 'home', item: joined, foods: [
    { title: '우유', place: 'FRIDGE', ...none }, { title: '건전지', place: 'PANTRY', ...none },
    { title: '시금치', place: 'FRIDGE', useBy: addDays(today, 2), suggested: true, boughtOn: addDays(today, -1) },
  ] };
  expect(jest.mocked(splitFridgeItem).mock.calls).toEqual([[input, 'request-1'], [input, 'request-1']]);
  expect(said()).toEqual(['3개로 나눴어요: 우유, 건전지 외 1개']);
  expect(question('우유 고치기')).toBeNull();
});

test('S24-S when someone else was first with it, what went in is said and the list is read again', async () => {
  const joined = food('f5', '치즈 간장', 'FRIDGE', 5);
  server = [joined];
  jest.mocked(splitFridgeItem).mockImplementation(async () => {
    server = [food('n1', '간장', 'PANTRY', null)];
    return { parted: false, first: null, others: [server[0]] };
  });
  await render(view());
  await shown(1);
  await fireEvent.press(button(/^치즈 간장, /));
  await fireEvent.press(button('2개로 나누기: 치즈 간장'));
  // Its own date goes on both, and that is said.
  expect(screen.getByText(/^소비기한은 모두 .+까지로 넣어요\./)).toBeTruthy();
  await fireEvent.press(button('2개로 나누기'));
  await waitFor(() => expect(rows()).toEqual(['간장']));
  expect(jest.mocked(splitFridgeItem).mock.calls[0][0].foods.map((one) => [one.title, one.useBy, one.suggested])).toEqual([['치즈', addDays(today, 5), false], ['간장', addDays(today, 5), false]]);
  expect(said()).toEqual(['나머지 1개는 넣었어요. 원래 것은 그사이 다른 가족이 고치거나 뺐으니 목록을 확인해 주세요: 치즈 간장']);
});
