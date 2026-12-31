import { AppState, Linking, StyleSheet } from 'react-native';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { addShoppingItem, createShoppingRequestId } from '@/features/shopping/shopping';
import { addDays, householdToday } from '@/shared/dates';
import { recipeSearchUrl } from '../dishes';
import { DishesView } from '../DishesView';
import { getFridge, type FridgeItem } from '../fridge';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('../fridge', () => ({ ...jest.requireActual('../fridge'), getFridge: jest.fn() }));
jest.mock('@/features/shopping/shopping', () => ({ ...jest.requireActual('@/features/shopping/shopping'), addShoppingItem: jest.fn(), createShoppingRequestId: jest.fn() }));

const today = householdToday();
const food = (title: string, days: number | null = null, suggested = false): FridgeItem => ({
  id: title, title, place: 'FRIDGE', use_by: days === null ? null : addDays(today, days), days_left: days, version: 1, suggested, days_kept: null, bought_on: null });
let server: FridgeItem[];
beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  let requests = 0;
  jest.mocked(createShoppingRequestId).mockImplementation(() => `request-${++requests}`);
  server = [food('시금치 한 단', -1, true), food('배추김치', null)];
  jest.mocked(getFridge).mockImplementation(async () => server);
  jest.mocked(addShoppingItem).mockResolvedValue({ id: 's1' } as never);
});
afterEach(() => { jest.restoreAllMocks(); });

const show = () => render(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 } }}>
  <DishesView householdId="home" />
</SafeAreaProvider>);
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const headers = () => screen.queryAllByRole('header').map((node) => node.props.children);
const rows = (part: string) => within(screen.getByLabelText(part)).getAllByRole('button').map((node) => String(node.props.accessibilityLabel));
const said = () => screen.queryAllByRole('status').map((node) => node.props.children);
const alerts = () => screen.queryAllByRole('alert').map((node) => node.props.children);
const [NOW, NEARLY] = ['지금 만들 수 있어요', '하나만 더 있으면 돼요'];

test('what can be made now is first, what uses up food to eat first in front; what lacks one thing says it', async () => {
  await show();
  await waitFor(() => expect(rows(NOW)).toEqual(['시금치된장국, 먼저 먹을 것 1개, 있는 것: 시금치', '시금치나물, 먼저 먹을 것 1개, 있는 것: 시금치', '김치볶음밥, 있는 것: 배추김치']));
  expect(headers()[0]).toBe(`${NOW} 3가지`);
  expect(jest.mocked(getFridge).mock.calls).toEqual([['home']]);
  expect(rows(NEARLY)).toContain('비빔밥, 먼저 먹을 것 1개, 달걀만 있으면 돼요, 있는 것: 시금치'.replace('돼요, 있는', '돼요 · 있는'));
  expect(screen.getByText(/^밥과 양념/)).toBeTruthy();
  // All three are shown, so there is no more to ask for.
  expect(screen.queryByRole('button', { name: new RegExp(`^${NOW} .*더 보기$`) })).toBeNull();
});

test('S24-Q a dish has the picture of what it is mostly made of, and an ingredient to buy its own; both are said in words alone', async () => {
  await show();
  await waitFor(() => expect(rows(NOW)).toHaveLength(3));
  const drawn = (name: string | RegExp) => within(button(name)).queryAllByTestId(/^food-/, { includeHiddenElements: true }).map((node) => node.props.testID);
  expect([/^시금치된장국, /, /^시금치나물, /, /^김치볶음밥, /, /^비빔밥, /].map(drawn)).toEqual([['food-spinach'], ['food-spinach'], ['food-kimchi'], ['food-bibimbap']]);
  await fireEvent.press(button(/^비빔밥, /));
  const egg = button('살 것에 적기: 달걀');
  expect(within(egg).getByText('🥚', { includeHiddenElements: true })).toBeTruthy();
  expect(within(egg).queryByText('🥚')).toBeNull();
  expect(drawn('살 것에 적기: 무')).toEqual(['food-radish']);
  // Beside the words of a chip it is the smaller one.
  expect(StyleSheet.flatten(within(button('살 것에 적기: 무')).getByTestId('food-radish', { includeHiddenElements: true }).props.style)).toMatchObject({ width: 20 });
  expect(screen.queryByText('🛒', { includeHiddenElements: true })).toBeNull();
});

test('six of each part are shown, and the rest when asked', async () => {
  server = [food('김치'), food('두부'), food('달걀'), food('대파'), food('양파'), food('감자')];
  await show();
  await waitFor(() => expect(rows(NOW)).toHaveLength(6));
  const more = (part: string) => screen.queryByRole('button', { name: new RegExp(`^${part} \\d+가지 더 보기$`) });
  const all = Number(/(\d+)가지$/.exec(headers()[0])![1]);
  expect(more(NOW)!.props.accessibilityLabel).toBe(`${NOW} ${all - 6}가지 더 보기`);
  await fireEvent.press(more(NOW)!);
  expect(rows(NOW)).toHaveLength(all);
  expect(more(NOW)).toBeNull();
  // The other part stays short.
  expect(rows(NEARLY)).toHaveLength(6);
  expect(more(NEARLY)).toBeTruthy();
});

test('a dish opens to what it lacks, which goes on the shopping list, and to a search for how it is made', async () => {
  await show();
  await waitFor(() => expect(rows(NOW)).toHaveLength(3));
  await fireEvent.press(button(/^시금치나물, /));
  const panel = (name: string) => screen.queryByLabelText(`${name} 자세히`);
  expect(within(panel('시금치나물')!).getByText('먼저 먹을 것: 시금치 (권장 날짜 1일 지남). 날짜가 지난 것은 상태를 먼저 확인하세요.')).toBeTruthy();
  expect(within(panel('시금치나물')!).queryAllByRole('button', { name: /^살 것에 적기/ })).toHaveLength(0);
  expect(within(panel('시금치나물')!).queryByText(/^있으면 더 좋은 것/)).toBeNull();
  await fireEvent.press(button('시금치나물 만드는 법 유튜브에서 찾기'));
  expect(jest.mocked(Linking.openURL).mock.calls).toEqual([[recipeSearchUrl('시금치나물')]]);
  // One is open at a time.
  await fireEvent.press(button(/^비빔밥, /));
  expect(panel('시금치나물')).toBeNull();
  expect(within(panel('비빔밥')!).getByText('누르면 살 것에 적어요.')).toBeTruthy();
  await fireEvent.press(within(panel('비빔밥')!).getByRole('button', { name: '살 것에 적기: 달걀' }));
  await waitFor(() => expect(said()).toEqual(['살 것에 적었어요: 달걀']));
  expect(jest.mocked(addShoppingItem).mock.calls).toEqual([[{ householdId: 'home', title: '달걀' }, 'request-1']]);
  jest.mocked(addShoppingItem).mockRejectedValueOnce({ code: 'PT409', message: 'ALREADY_LISTED' });
  await fireEvent.press(within(panel('비빔밥')!).getByRole('button', { name: '살 것에 적기: 소고기' }));
  await waitFor(() => expect(alerts()).toEqual(['이미 살 것에 있어요.']));
  expect(said()).toEqual([]);
  await fireEvent.press(button(/^비빔밥, /));
  expect(panel('비빔밥')).toBeNull();
  await fireEvent.press(button(/^김치볶음밥, /));
  expect(alerts()).toEqual([]);
  expect(within(panel('김치볶음밥')!).queryByText(/^먼저 먹을 것/)).toBeNull();
  expect(within(panel('김치볶음밥')!).getByText('있으면 더 좋은 것이에요. 누르면 살 것에 적어요.')).toBeTruthy();
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('no app'));
  await fireEvent.press(button('김치볶음밥 만드는 법 유튜브에서 찾기'));
  await waitFor(() => expect(alerts()).toEqual(['유튜브를 열지 못했어요. 잠시 뒤 다시 시도해 주세요.']));
});

test('any of several that would do is offered, one that is not past its date asks for no look', async () => {
  server = [food('김치', 1)];
  await show();
  await fireEvent.press(await screen.findByRole('button', { name: '김치찌개, 먼저 먹을 것 1개, 돼지고기 또는 참치 또는 햄만 있으면 돼요 · 있는 것: 김치' }));
  const panel = within(screen.getByLabelText('김치찌개 자세히'));
  expect(panel.getByText('하나만 있으면 돼요. 누르면 살 것에 적어요.')).toBeTruthy();
  expect(panel.getByText('먼저 먹을 것: 김치 (D-1)')).toBeTruthy();
  expect(panel.getAllByRole('button', { name: /^살 것에 적기/ }).map((node) => node.props.accessibilityLabel))
    .toEqual(['돼지고기', '참치', '햄', '두부', '대파', '양파'].map((name) => `살 것에 적기: ${name}`));
  expect(panel.getByText('있으면 더 좋은 것')).toBeTruthy();
});

test('an empty fridge, one with nothing to cook and one that cannot be read say so', async () => {
  server = [];
  await show();
  expect(await screen.findByText(/^냉장고에 적은 것이 없어요\. 있는 것을 적으면/)).toBeTruthy();
  expect(headers()).toEqual([]);
  await screen.unmount();
  // A part with nothing in it is left out.
  server = [food('단호박')];
  await show();
  await waitFor(() => expect(headers()).toEqual([`${NOW} 1가지`]));
  await screen.unmount();
  server = [food('엄마가 부탁한 그것')];
  await show();
  expect(await screen.findByText(/^냉장고에 적은 것으로 만들 요리를 찾지 못했어요/)).toBeTruthy();
  await screen.unmount();
  jest.mocked(getFridge).mockRejectedValueOnce(new TypeError('Network request failed'));
  await show();
  await waitFor(() => expect(alerts()).toEqual(['네트워크를 확인하고 다시 시도해 주세요.']));
  server = [food('김치')];
  await fireEvent.press(button('냉장고 다시 불러오기'));
  await waitFor(() => expect(rows(NOW)).toEqual(['김치볶음밥, 있는 것: 김치']));
});
