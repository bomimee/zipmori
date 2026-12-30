import type { PropsWithChildren } from 'react';
import { AppState, StyleSheet, Text, type AppStateStatus } from 'react-native';
import { router, Stack } from 'expo-router';
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import TabLayout from '../../../../app/(tabs)/_layout';
import Items from '../../../../app/(tabs)/items';
import Shopping from '../../../../app/(tabs)/shopping';
import Dishes from '../../../../app/dishes';
import Fridge from '../../../../app/fridge';
import FridgeWaste from '../../../../app/fridge-waste';
import PutAway from '../../../../app/put-away';
import { getInitialSession } from '@/features/auth/auth';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { listHouseholds } from '@/features/household/household';
import { addFridgeItem, getFridge, putFridgeItems, type FridgeItem } from '@/features/fridge/fridge';
import { getWaste } from '@/features/fridge/waste';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { readHouseholdSelection } from '@/features/household/selectionStorage';
import { listItems } from '@/features/items/items';
import { addDays, householdToday } from '@/shared/dates';
import { colors } from '@/shared/ui/theme';
import { buyShoppingItem, createShoppingRequestId, getShoppingList, type ShoppingList } from '../shopping';
import { getStaples } from '../staples';

// The real routes and screens; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/auth', () => ({ getInitialSession: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: { onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })) } } }));
jest.mock('@/features/household/household', () => ({
  ...jest.requireActual('@/features/household/household'),
  listHouseholds: jest.fn().mockResolvedValue([{ id: 'synthetic-home', name: '우리 가족', version: 1 }]),
  listHouseholdMembers: jest.fn().mockResolvedValue([{ household_id: 'synthetic-home', user_id: 'synthetic-account', role: 'ADMIN', joined_at: '2026-01-01T00:00:00Z' }]),
}));
jest.mock('@/features/household/selectionStorage', () => ({ readHouseholdSelection: jest.fn().mockResolvedValue(null), writeHouseholdSelection: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/features/items/items', () => ({ ...jest.requireActual('@/features/items/items'), listItems: jest.fn() }));
jest.mock('@/features/fridge/fridge', () => ({ ...jest.requireActual('@/features/fridge/fridge'), getFridge: jest.fn(), addFridgeItem: jest.fn(), putFridgeItems: jest.fn() }));
jest.mock('@/features/fridge/waste', () => ({ ...jest.requireActual('@/features/fridge/waste'), getWaste: jest.fn() }));
jest.mock('../shopping', () => ({
  ...jest.requireActual('../shopping'), getShoppingList: jest.fn(), buyShoppingItem: jest.fn(), createShoppingRequestId: jest.fn(),
}));
jest.mock('../staples', () => ({ ...jest.requireActual('../staples'), getStaples: jest.fn() }));

const home = { id: 'synthetic-home', name: '우리 가족', version: 1 };
const other = { id: 'other-home', name: '다른 가족', version: 1 };
/** The app comes back to the front: every listener hears it, as with AppState. */
let foreground: (state: AppStateStatus) => void;
// A minimal stand-in for the server: what was bought is what the next read says.
let stored: ShoppingList;
beforeEach(() => {
  const listeners = new Set<(state: AppStateStatus) => void>();
  foreground = (state) => { listeners.forEach((listener) => listener(state)); };
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => {
    listeners.add(callback);
    return { remove: jest.fn(() => { listeners.delete(callback); }) };
  });
  jest.mocked(listHouseholds).mockResolvedValue([home]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(null);
  stored = {
    supplies: [{ consumable_id: 'c1', round: 2, title: '정수기 필터', item_name: '거실 정수기', days_left: 3, status: 'DUE_SOON', model_number: null, purchase_url: null }],
    items: [{ id: 's1', title: '우유', created_by: 'other-synthetic-account' }],
    bought: [],
  };
  jest.mocked(getStaples).mockResolvedValue(null);
  jest.mocked(getWaste).mockReset().mockResolvedValue([]);
  jest.mocked(getFridge).mockReset().mockResolvedValue([]);
  jest.mocked(getInitialSession).mockResolvedValue({ user: { id: 'synthetic-account' } } as never);
  jest.mocked(listItems).mockResolvedValue({ rows: [], next: null });
  jest.mocked(createShoppingRequestId).mockReturnValue('request');
  jest.mocked(getShoppingList).mockImplementation(async () => JSON.parse(JSON.stringify(stored)) as ShoppingList);
  jest.mocked(buyShoppingItem).mockImplementation(async ({ itemId }) => {
    const line = stored.items.find((entry) => entry.id === itemId)!;
    stored.items = stored.items.filter((entry) => entry !== line);
    stored.bought.unshift({ id: line.id, title: line.title, consumable_id: null, bought_by: 'synthetic-account', bought_at: new Date().toISOString() });
  });
});

function Providers({ children }: PropsWithChildren) {
  return <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
    <AuthProvider><HouseholdProvider>{children}</HouseholdProvider></AuthProvider>
  </SafeAreaProvider>;
}
const stub = (text: string) => function Stub() { return <Text>{text}</Text>; };
const routes = {
  _layout: () => <Stack screenOptions={{ headerShown: false }} />,
  '(tabs)/_layout': TabLayout, '(tabs)/index': stub('홈'), '(tabs)/items': Items, '(tabs)/tasks': stub('집안일'), '(tabs)/shopping': Shopping,
  '(tabs)/family': stub('가족'),
  'consumables/index': stub('소모품 목록'), 'consumables/[id]': stub('소모품 상세'), 'put-away': PutAway, fridge: Fridge, 'fridge-waste': FridgeWaste, dishes: Dishes, start: stub('시작 화면'), households: stub('가족 공간 선택'),
};

test('S23-G/S24-A the shopping tab, from the bottom bar and from the items tab, is the list of the household in use; a part leads to its consumable, and coming back reads the list again', async () => {
  await renderRouter(routes, { initialUrl: '/items', wrapper: Providers });
  expect(getShoppingList).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByRole('button', { name: '장보기 목록' }));
  await waitFor(() => expect(screen).toHavePathname('/shopping'));
  // The tab itself, with its own title and the bottom bar still there.
  expect(await screen.findByRole('header', { name: '살 것 2개' })).toBeTruthy();
  expect(screen.getByRole('header', { name: '장보기' })).toBeTruthy();
  expect(router.canDismiss()).toBe(false);
  expect(jest.mocked(getShoppingList).mock.calls).toEqual([['synthetic-home']]);
  // Without nicknames a member is named by the start of the account id.
  expect(screen.getByRole('checkbox', { name: '우유 샀어요, 적은 사람: 구성원 other-sy', checked: false })).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', { name: '소모품 보기: 정수기 필터' }));
  await waitFor(() => expect(screen).toHavePathname('/consumables/c1'));
  expect(screen.getByText('소모품 상세')).toBeTruthy();
  // Replaced there meanwhile: back on the list it is read again and the part is gone.
  stored.supplies = [];
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/shopping'));
  await waitFor(() => expect(screen.queryByRole('checkbox', { name: /^정수기 필터 샀어요/ })).toBeNull());
  expect(screen.getByRole('header', { name: '살 것 1개' })).toBeTruthy();
  expect(jest.mocked(getShoppingList).mock.calls).toEqual([['synthetic-home'], ['synthetic-home']]);

  // Bought by the account of the session: sent for this household, and shown as mine.
  await fireEvent.press(screen.getByRole('checkbox', { name: '우유 샀어요, 적은 사람: 구성원 other-sy', checked: false }));
  expect(await screen.findByRole('checkbox', { name: '우유 샀어요, 산 사람: 나 · 오늘', checked: true })).toBeTruthy();
  expect(jest.mocked(buyShoppingItem).mock.calls).toEqual([[{ householdId: 'synthetic-home', itemId: 's1' }, 'request']]);
  expect(screen.getByText('샀어요: 우유')).toBeTruthy();
  await waitFor(() => expect(jest.mocked(getShoppingList).mock.calls).toHaveLength(3));
  expect(screen.getByText('살 것이 없어요. 필요한 것이 생기면 위에 적어 주세요.')).toBeTruthy();

  // Left for another tab and opened from the bottom bar, it is read again.
  await fireEvent.press(screen.getByText('물건'));
  await waitFor(() => expect(screen).toHavePathname('/items'));
  await fireEvent.press(screen.getByText('장보기'));
  await waitFor(() => expect(screen).toHavePathname('/shopping'));
  await waitFor(() => expect(jest.mocked(getShoppingList).mock.calls).toHaveLength(4));
});

test('S23-G the list opened by its address needs a signed-in account with a household', async () => {
  jest.mocked(getInitialSession).mockResolvedValue(null as never);
  await renderRouter(routes, { initialUrl: '/shopping', wrapper: Providers });
  await waitFor(() => expect(screen).toHavePathname('/start'));
  expect(screen.getByText('시작 화면')).toBeTruthy();
  expect(getShoppingList).not.toHaveBeenCalled();
});

test('S23-G when the household in use changes under the open list, the list starts over for the other one', async () => {
  const theirs: ShoppingList = { supplies: [], items: [{ id: 's9', title: '달걀', created_by: 'synthetic-account' }], bought: [] };
  jest.mocked(getShoppingList).mockImplementation(async (householdId) => JSON.parse(JSON.stringify(householdId === other.id ? theirs : stored)) as ShoppingList);
  jest.mocked(listHouseholds).mockResolvedValue([home, other]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(home.id);
  await renderRouter(routes, { initialUrl: '/shopping', wrapper: Providers });
  expect(await screen.findByRole('header', { name: '살 것 2개' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('checkbox', { name: /^우유 샀어요/, checked: false }));
  expect(await screen.findByText('샀어요: 우유')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('살 것 적기'), '휴지');
  expect(screen.getByLabelText('살 것 적기').props.value).toBe('휴지');

  // Taken out of the first household meanwhile: back in the app, the one that is left is the one in use.
  jest.mocked(listHouseholds).mockResolvedValue([other]);
  await act(async () => { foreground('active'); });
  expect(await screen.findByRole('checkbox', { name: '달걀 샀어요, 적은 사람: 나', checked: false })).toBeTruthy();
  expect(jest.mocked(getShoppingList).mock.calls.at(-1)).toEqual([other.id]);
  expect(screen.queryByRole('checkbox', { name: /^우유 샀어요/ })).toBeNull();
  // Nothing of the first one's visit is carried over: neither the line being typed for its list nor what its command answered.
  expect(screen.getByLabelText('살 것 적기').props.value).toBe('');
  expect(screen.queryByText('샀어요: 우유')).toBeNull();
});

test('S24-B the tab shows what to buy or the fridge: which one is in the address, and each is read when it is shown', async () => {
  const milk: FridgeItem = { id: 'f1', title: '우유', place: 'FRIDGE', use_by: null, days_left: null, version: 1, suggested: false, days_kept: 0, bought_on: null };
  const kimchi: FridgeItem = { ...milk, id: 'f2', title: '김치' };
  jest.mocked(getFridge).mockImplementation(async (householdId) => [householdId === other.id ? kimchi : milk]);
  jest.mocked(listHouseholds).mockResolvedValue([home, other]);
  jest.mocked(readHouseholdSelection).mockResolvedValue(home.id);
  await renderRouter(routes, { initialUrl: '/shopping', wrapper: Providers });
  expect(await screen.findByRole('header', { name: '살 것 2개' })).toBeTruthy();
  const pill = (name: string) => screen.getByRole('button', { name }).props.accessibilityState;
  expect([pill('살 것 보기'), pill('냉장고 보기')]).toMatchObject([{ selected: true }, { selected: false }]);
  // S24-K-A: beside the list only what needs eating is asked for; nothing here has a date, so the way to the fridge is plain.
  expect(jest.mocked(getFridge).mock.calls).toEqual([['synthetic-home']]);
  jest.mocked(getFridge).mockClear();
  await fireEvent.press(screen.getByRole('button', { name: '냉장고 보기' }));
  expect(await screen.findByRole('header', { name: '냉장고에 있는 것 1개' })).toBeTruthy();
  expect(screen).toHaveSearchParams({ view: 'fridge' });
  expect([pill('살 것 보기'), pill('냉장고 보기')]).toMatchObject([{ selected: false }, { selected: true }]);
  expect(screen.queryByLabelText('살 것 적기')).toBeNull();
  expect(jest.mocked(getFridge).mock.calls).toEqual([['synthetic-home']]);
  await fireEvent.press(screen.getByRole('button', { name: '살 것 보기' }));
  expect(await screen.findByRole('header', { name: '살 것 2개' })).toBeTruthy();
  expect(screen).toHaveSearchParams({});
  expect(router.canDismiss()).toBe(false);

  // Another household in use has its own fridge, and nothing typed for the first one is carried over.
  await fireEvent.press(screen.getByRole('button', { name: '냉장고 보기' }));
  await fireEvent.changeText(await screen.findByLabelText('냉장고에 넣을 것 적기'), '두부');
  jest.mocked(listHouseholds).mockResolvedValue([other]);
  await act(async () => { foreground('active'); });
  expect(await screen.findByRole('button', { name: '김치, 냉장' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '우유, 냉장' })).toBeNull();
  expect(screen.getByLabelText('냉장고에 넣을 것 적기').props.value).toBe('');
});

test('S24-K-A beside the list the way to the fridge says what needs eating, read again when something of the list went in', async () => {
  const food = (id: string, title: string, days: number, suggested = false): FridgeItem => ({
    id, title, place: 'FRIDGE', use_by: addDays(householdToday(), days), days_left: days, version: 1, suggested, days_kept: 0, bought_on: null });
  let fridge = [food('f1', '시금치', -1, true)];
  jest.mocked(getFridge).mockImplementation(async () => fridge);
  stored = { supplies: [], items: [], bought: [{ id: 'b1', title: '두부', consumable_id: null, bought_by: 'synthetic-account', bought_at: new Date().toISOString(), stored: false }] };
  jest.mocked(addFridgeItem).mockImplementation(async () => { fridge = [food('f2', '두부', -2), ...fridge]; return null; });
  const mark = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).backgroundColor;
  await renderRouter(routes, { initialUrl: '/shopping', wrapper: Providers });
  expect(await screen.findByRole('button', { name: '냉장고 보기, 먼저 먹을 것 1개' })).toBeTruthy();
  expect(mark('1')).toBe(colors.warn);
  await fireEvent.press(await screen.findByRole('button', { name: '냉장고에 넣기: 두부' }));
  await fireEvent.press(screen.getByRole('button', { name: '냉장고에 넣기' }));
  const pill = await screen.findByRole('button', { name: '냉장고 보기, 날짜 지난 것 1개 · 먼저 먹을 것 1개' });
  expect(mark('2')).toBe(colors.danger);
  // In the fridge the headings say it, so the button only says where one is.
  await fireEvent.press(pill);
  expect(await screen.findByRole('header', { name: '날짜가 지났어요 1개' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '냉장고 보기' }).props.accessibilityState).toMatchObject({ selected: true });
  expect(screen.queryByText('2')).toBeNull();
  // Back at the list it is read again; a fridge that cannot be read is no trouble of the list.
  jest.mocked(getFridge).mockRejectedValue(new TypeError('Network request failed'));
  await fireEvent.press(screen.getByRole('button', { name: '살 것 보기' }));
  expect(await screen.findByRole('checkbox', { name: /^두부 샀어요/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: '냉장고 보기' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('S24-B a link opens the fridge itself', async () => {
  await renderRouter(routes, { initialUrl: '/shopping?view=fridge', wrapper: Providers });
  expect(await screen.findByText(/^아직 적은 것이 없어요/)).toBeTruthy();
  expect(getFridge).toHaveBeenCalledTimes(1);
  expect(getShoppingList).not.toHaveBeenCalled();
});

test('S24-J-A what was bought is put away on a screen of its own; from there the fridge opens in its place, and going back leads to the list', async () => {
  const line = (id: string, title: string) => ({ id, title, consumable_id: null, bought_by: 'synthetic-account', bought_at: new Date().toISOString(), stored: false });
  stored = { supplies: [], items: [], bought: [line('b1', '우유'), line('b2', '만두')] };
  jest.mocked(putFridgeItems).mockImplementation(async ({ foods }) => {
    stored.bought = stored.bought.map((entry) => ({ ...entry, stored: true }));
    return foods.map((food) => ({ shoppingItemId: food.shoppingItemId!, outcome: 'PUT' as const, item: null }));
  });
  await renderRouter(routes, { initialUrl: '/shopping', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '산 것 2개 한꺼번에 냉장고에 넣기' }));
  await waitFor(() => expect(screen).toHavePathname('/put-away'));
  expect(screen.getByRole('header', { name: '산 것 냉장고에 넣기' })).toBeTruthy();
  await fireEvent.press(await screen.findByRole('button', { name: '2개 냉장고에 넣기' }));
  expect(await screen.findByText('냉장고에 2개를 넣었어요.')).toBeTruthy();
  expect(jest.mocked(putFridgeItems).mock.calls[0][0].householdId).toBe('synthetic-home');
  await fireEvent.press(screen.getByRole('button', { name: '냉장고 보기' }));
  await waitFor(() => expect(screen).toHavePathname('/fridge'));
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/shopping'));
  // Read again: both are in the fridge, and nothing is left to put away.
  await waitFor(() => expect(screen.queryByRole('button', { name: /한꺼번에 냉장고에 넣기$/ })).toBeNull());
  expect(await screen.findByRole('checkbox', { name: /^우유 샀어요.*냉장고에 넣음$/ })).toBeTruthy();

  // Or straight back to the list.
  stored.bought = [line('b3', '두부'), line('b4', '김치')];
  await act(async () => { router.push('/put-away'); });
  await fireEvent.press(await screen.findByRole('button', { name: '2개 냉장고에 넣기' }));
  await fireEvent.press(await screen.findByRole('button', { name: '장보기로 가기' }));
  await waitFor(() => expect(screen).toHavePathname('/shopping'));
  expect(router.canDismiss()).toBe(false);
});

test('S24-J-B from the list and from the fridge a receipt opens the same screen, ready for its photo', async () => {
  await renderRouter(routes, { initialUrl: '/shopping', wrapper: Providers });
  for (const name of ['영수증으로 산 것 표시하기', '영수증으로 채우기']) {
    await fireEvent.press(await screen.findByRole('button', { name }));
    await waitFor(() => expect(screen).toHavePathname('/put-away'));
    expect(screen).toHaveSearchParams({ receipt: '1' });
    expect(await screen.findByRole('button', { name: '영수증 찍기' })).toBeTruthy();
    expect(screen.getByRole('header', { name: '영수증으로 산 것 정리' })).toBeTruthy();
    await act(async () => { router.back(); });
    await waitFor(() => expect(screen).toHavePathname('/shopping'));
    await fireEvent.press(await screen.findByRole('button', { name: '냉장고 보기' }));
  }
  // Opened for what was bought, it waits to be asked for.
  await act(async () => { router.push('/put-away'); });
  expect(await screen.findByRole('button', { name: '영수증으로 채우기' })).toBeTruthy();
  expect(screen.getByRole('header', { name: '산 것 냉장고에 넣기' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '영수증 찍기' })).toBeNull();
});

test('S24-N what was thrown away is looked back on from the fridge of the tab and from the fridge on its own; going back leads there', async () => {
  jest.mocked(getWaste).mockResolvedValue([{ id: 'w1', title: '두부', thrown_on: householdToday() }]);
  await renderRouter(routes, { initialUrl: '/shopping?view=fridge', wrapper: Providers });
  await fireEvent.press(await screen.findByRole('button', { name: '버린 음식 돌아보기' }));
  await waitFor(() => expect(screen).toHavePathname('/fridge-waste'));
  expect(screen.getByRole('header', { name: '버린 음식 돌아보기' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: '두부, 오늘' })).toBeTruthy();
  expect(jest.mocked(getWaste).mock.calls.at(-1)![0].householdId).toBe('synthetic-home');
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/shopping'));
  expect(screen).toHaveSearchParams({ view: 'fridge' });
  await act(async () => { router.push('/fridge'); });
  await waitFor(() => expect(screen).toHavePathname('/fridge'));
  await fireEvent.press(await screen.findByRole('button', { name: '버린 음식 돌아보기' }));
  await waitFor(() => expect(screen).toHavePathname('/fridge-waste'));
  await act(async () => { router.back(); });
  await waitFor(() => expect(screen).toHavePathname('/fridge'));
});

test('S24-O what can be cooked opens from the fridge of the tab and from the fridge on its own; going back leads there', async () => {
  jest.mocked(getFridge).mockResolvedValue([{ id: 'f1', title: '두부', place: 'FRIDGE', use_by: null, days_left: null, version: 1, suggested: false, days_kept: 0, bought_on: null }]);
  for (const from of ['/shopping?view=fridge', '/fridge'] as const) {
    if (from === '/fridge') await act(async () => { router.push(from); });
    else await renderRouter(routes, { initialUrl: from, wrapper: Providers });
    const there = from.split('?')[0];
    await waitFor(() => expect(screen).toHavePathname(there));
    await fireEvent.press(await screen.findByRole('button', { name: '있는 것으로 해먹을 요리 보기' }));
    await waitFor(() => expect(screen).toHavePathname('/dishes'));
    expect(screen.getByRole('header', { name: '해먹을 요리' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: '두부조림, 있는 것: 두부' })).toBeTruthy();
    expect(jest.mocked(getFridge).mock.calls.at(-1)).toEqual(['synthetic-home']);
    await act(async () => { router.back(); });
    await waitFor(() => expect(screen).toHavePathname(there));
  }
});
