import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { addDays, addMonths, formatDay, householdToday, monthStart } from '@/shared/dates';
import { createFridgeRequestId } from '../fridge';
import { getWaste, monthName, removeWaste, type Waste } from '../waste';
import { WasteView } from '../WasteView';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('../fridge', () => ({ ...jest.requireActual('../fridge'), createFridgeRequestId: jest.fn() }));
jest.mock('../waste', () => ({ ...jest.requireActual('../waste'), getWaste: jest.fn(), removeWaste: jest.fn() }));

const today = householdToday();
const first = monthStart(today);
const [last, earlier] = [addMonths(first, -1), addMonths(first, -2)];
const names = [first, last, earlier].map((month) => monthName(month, today));
const inWords = (day: string) => formatDay(day, today);
let server: Waste[];
let made: number;
const thrown = (title: string, thrown_on: string): Waste => ({ id: `w${++made}`, title, thrown_on });
beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let requests = 0;
  jest.mocked(createFridgeRequestId).mockImplementation(() => `request-${++requests}`);
  made = 0;
  // The first of the month is a day of this one, whatever today is.
  server = [thrown('시금치 한 단', first), thrown('우유', first), thrown('시금치', first), thrown('두부', addDays(first, -1)), thrown('우유', last), thrown('무', last), thrown('우유', last), thrown('콩나물', addDays(last, -1))];
  jest.mocked(getWaste).mockImplementation(async ({ from, to }) => JSON.parse(JSON.stringify(server.filter(({ thrown_on: day }) => day >= from && day <= to))) as Waste[]);
  jest.mocked(removeWaste).mockImplementation(async ({ wasteId }) => { server = server.filter(({ id }) => id !== wasteId); });
});
afterEach(() => { jest.restoreAllMocks(); });

const show = () => render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
  <WasteView householdId="home" />
</SafeAreaProvider>);
const button = (name: string) => screen.getByRole('button', { name });
const headers = () => screen.queryAllByRole('header').map((node) => node.props.children);
const rows = () => {
  const list = screen.queryByLabelText('버린 음식');
  return list && within(list).getAllByRole('button').map((node) => node.props.accessibilityLabel);
};
const said = () => screen.queryAllByRole('status').map((node) => node.props.children);
const alerts = () => screen.queryAllByRole('alert').map((node) => node.props.children);
const often = '자주 버린 것부터 보여요. 다음 장보기 때는 조금만 사 보세요.';

test('this month is shown by food, the most often first, with what the last month was', async () => {
  let answer = () => {};
  jest.mocked(getWaste).mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve(server.filter(({ thrown_on: day }) => day >= last)); }));
  await show();
  expect(screen.getByText('버린 음식을 불러오고 있어요.')).toBeTruthy();
  expect(headers()).toEqual([names[0]]);
  await act(async () => { answer(); });
  await waitFor(() => expect(headers()).toEqual([names[0], '버린 음식 3개']));
  expect(jest.mocked(getWaste).mock.calls).toEqual([[{ householdId: 'home', from: last, to: addDays(addMonths(first, 1), -1) }]]);
  expect(screen.getByText(`${names[1]}에는 4개였어요.`)).toBeTruthy();
  expect(rows()).toEqual([`시금치, 2번, ${inWords(first)}, ${inWords(first)}`, `우유, ${inWords(first)}`]);
  expect(screen.getByText(often)).toBeTruthy();
  expect(screen.getByText("냉장고에서 '버렸어요'를 누르면 여기에 모여요. 누가 버렸는지는 남기지 않아요.")).toBeTruthy();
  expect(button('다음 달 보기')).toBeDisabled();
});

test('the months before can be looked at, twelve in all, each compared with the one before it', async () => {
  await show();
  await waitFor(() => expect(rows()).toHaveLength(2));
  await fireEvent.press(button('이전 달 보기'));
  await waitFor(() => expect(headers()).toEqual([names[1], '버린 음식 4개']));
  expect(screen.getByText(`${monthName(earlier, today)}보다 3개 늘었어요.`)).toBeTruthy();
  expect(rows()).toEqual([`우유, 2번, ${inWords(last)}, ${inWords(last)}`, `두부, ${inWords(addDays(first, -1))}`, `무, ${inWords(last)}`]);
  await fireEvent.press(button('이전 달 보기'));
  await waitFor(() => expect(headers()).toEqual([names[2], '버린 음식 1개']));
  // Nothing was written down before it, so there is nothing to compare with, and once is not often.
  expect(screen.queryByText(/줄었어요|늘었어요|같아요|였어요/)).toBeNull();
  expect(screen.queryByText(often)).toBeNull();
  for (let month = 3; month < 12; month += 1) await fireEvent.press(button('이전 달 보기'));
  await waitFor(() => expect(headers()).toEqual([monthName(addMonths(first, -11), today), '버린 음식']));
  expect(screen.getByText(`${monthName(addMonths(first, -11), today)}에 버렸다고 적은 음식이 없어요.`)).toBeTruthy();
  expect(rows()).toBeNull();
  expect(button('이전 달 보기')).toBeDisabled();
  await fireEvent.press(button('다음 달 보기'));
  expect(button('이전 달 보기')).not.toBeDisabled();
});

test('a food opens to its days, where one written down by mistake is taken off', async () => {
  await show();
  await waitFor(() => expect(rows()).toHaveLength(2));
  const row = `시금치, 2번, ${inWords(first)}, ${inWords(first)}`;
  await fireEvent.press(button(row));
  const panel = () => screen.queryByLabelText('시금치 버린 날');
  expect(within(panel()!).getByText(/^냉장고에서는 보통 \d+일쯤 가요\.$/)).toBeTruthy();
  await fireEvent.press(button(row));
  expect(panel()).toBeNull();
  await fireEvent.press(button(row));
  // It is gone at once, before what is left is read again.
  let answer = () => {};
  jest.mocked(getWaste).mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve([...server].filter(({ thrown_on: day }) => day >= last)); }));
  await fireEvent.press(button(`기록 지우기: 시금치 한 단, ${inWords(first)}`));
  await waitFor(() => expect(said()).toEqual(['기록을 지웠어요: 시금치 한 단']));
  expect(jest.mocked(removeWaste).mock.calls).toEqual([[{ householdId: 'home', wasteId: 'w1' }, 'request-1']]);
  expect(headers()).toEqual([names[0], '버린 음식 2개']);
  await waitFor(() => expect(getWaste).toHaveBeenCalledTimes(2));
  await act(async () => { answer(); });
  expect(headers()).toEqual([names[0], '버린 음식 2개']);
  // Another family member took it off first.
  jest.mocked(removeWaste).mockRejectedValueOnce({ code: 'PT404', message: 'NOT_FOUND' });
  await fireEvent.press(button(`기록 지우기: 시금치, ${inWords(first)}`));
  await waitFor(() => expect(alerts()).toEqual(['이미 지운 기록이에요.']));
  // What was said is about this month.
  await fireEvent.press(button('이전 달 보기'));
  await waitFor(() => expect(rows()).toHaveLength(3));
  expect(alerts()).toEqual([]);
  // A food whose keeping time is not known says nothing of it, and what was open is closed.
  await fireEvent.press(button(`우유, 2번, ${inWords(last)}, ${inWords(last)}`));
  expect(within(screen.getByLabelText('우유 버린 날')).queryByText(/보통/)).toBeNull();
  await fireEvent.press(button('다음 달 보기'));
  await waitFor(() => expect(headers()).toEqual([names[0], '버린 음식 2개']));
  expect(screen.queryByLabelText('우유 버린 날')).toBeNull();
});

test('what cannot be read is said, and read again', async () => {
  jest.mocked(getWaste).mockRejectedValueOnce({ code: 'PGRST202', message: 'x' });
  await show();
  await waitFor(() => expect(alerts()).toEqual(['서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.']));
  await fireEvent.press(button('버린 음식 다시 불러오기'));
  await waitFor(() => expect(rows()).toHaveLength(2));
});
