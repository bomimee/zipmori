import type { ReactElement } from 'react';
import { AppState, Linking, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { addFridgeItem } from '@/features/fridge/fridge';
import { getWaste } from '@/features/fridge/waste';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import { colors } from '@/shared/ui/theme';
import { ShoppingListView } from '../ShoppingListView';
import {
  addShoppingItem, buyConsumableSupply, buyShoppingItem, createShoppingRequestId, getShoppingList, removeShoppingItem, returnShoppingItem,
  type BoughtItem, type ShoppingItem, type ShoppingList, type ShoppingSupply,
} from '../shopping';
import { addShoppingItems, getStaples, splitShoppingItem } from '../staples';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
const mockNames = new Map([['dad-account', '아빠'], ['mom-account', '엄마']]);
jest.mock('@/features/household/MemberNames', () => ({
  ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: () => mockNames,
}));
jest.mock('../shopping', () => ({
  ...jest.requireActual('../shopping'), getShoppingList: jest.fn(), addShoppingItem: jest.fn(), buyShoppingItem: jest.fn(),
  buyConsumableSupply: jest.fn(), returnShoppingItem: jest.fn(), removeShoppingItem: jest.fn(), createShoppingRequestId: jest.fn(),
}));
// The names the household often buys have their own test (StaplesCard.test.tsx); here there are none to see.
jest.mock('../staples', () => ({ ...jest.requireActual('../staples'), getStaples: jest.fn(), addShoppingItems: jest.fn(), splitShoppingItem: jest.fn() }));
jest.mock('@/features/fridge/fridge', () => ({ ...jest.requireActual('@/features/fridge/fridge'), addFridgeItem: jest.fn() }));
jest.mock('@/features/fridge/waste', () => ({ ...jest.requireActual('@/features/fridge/waste'), getWaste: jest.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}
// Now is today in the household, a day ago is yesterday there.
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const brush: ShoppingSupply = {
  consumable_id: 'c2', round: 1, title: '칫솔', item_name: '욕실', days_left: -2, status: 'OVERDUE', model_number: null, purchase_url: null,
};
const filter: ShoppingSupply = {
  consumable_id: 'c1', round: 2, title: '정수기 필터', item_name: '거실 정수기', days_left: 3, status: 'DUE_SOON', model_number: 'F-123',
  purchase_url: 'https://shop.example/filter',
};
const parts: Record<string, ShoppingSupply> = { c1: filter, c2: brush };
const milk: ShoppingItem = { id: 's1', title: '우유', created_by: 'dad-account' };
const eggs: ShoppingItem = { id: 's2', title: '달걀', created_by: 'me-account' };
const juice: ShoppingItem = { id: 's5', title: '주스', created_by: 'mom-account' };
const rice = (): BoughtItem => ({ id: 's3', title: '쌀', consumable_id: null, bought_by: 'mom-account', bought_at: hoursAgo(24) });
const bulb = (): BoughtItem => ({ id: 's4', title: '전구', consumable_id: 'c9', bought_by: null, bought_at: hoursAgo(24) });
const list = (given: Partial<ShoppingList> = {}): ShoppingList => ({ supplies: [], items: [], bought: [], ...given });
const everything = () => list({ supplies: [brush, filter], items: [milk, eggs], bought: [rice(), bulb()] });

const labels = {
  brush: '칫솔 샀어요, 욕실 · 교체 지남 · D+2',
  filter: '정수기 필터 샀어요, 거실 정수기 · 교체 임박 · D-3 · 규격 F-123',
  milk: '우유 샀어요, 적은 사람: 아빠',
  eggs: '달걀 샀어요, 적은 사람: 나',
  juice: '주스 샀어요, 적은 사람: 엄마',
  rice: '쌀 샀어요, 산 사람: 엄마 · 어제',
  bulb: '전구 샀어요, 어제',
  mine: (title: string) => `${title} 샀어요, 산 사람: 나 · 오늘`,
};
/** The rows as `controls` lists them: a part with its consumable and its shops, a written line with the way to take it off. */
const rows = {
  brush: [`[ ] ${labels.brush}`, '소모품 보기: 칫솔', '쿠팡에서 최저가 검색: 칫솔'],
  filter: [`[ ] ${labels.filter}`, '소모품 보기: 정수기 필터', '쿠팡에서 최저가 검색: 정수기 필터 F-123', '구매 링크 열기: 정수기 필터'],
  milk: [`[ ] ${labels.milk}`, '목록에서 지우기: 우유'],
  eggs: [`[ ] ${labels.eggs}`, '목록에서 지우기: 달걀'],
  juice: [`[ ] ${labels.juice}`, '목록에서 지우기: 주스'],
  rice: [`[x] ${labels.rice}`],
  bulb: [`[x] ${labels.bulb}`, '소모품 보기: 전구'],
};
const coupang = (words: string) => `https://www.coupang.com/np/search?q=${encodeURIComponent(words)}&sorter=salePriceAsc`;
const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const show = (element: ReactElement) => render(wrap(element));
const view = (extra: { refreshSignal?: number; onOpenConsumable?: (id: string) => void; onPutAway?: () => void; onReadReceipt?: () => void; householdId?: string } = {}) =>
  <ShoppingListView householdId={extra.householdId ?? 'home'} refreshSignal={extra.refreshSignal} onOpenConsumable={extra.onOpenConsumable ?? jest.fn()}
    onPutAway={extra.onPutAway ?? jest.fn()} onReadReceipt={extra.onReadReceipt ?? jest.fn()} />;

type Host = ReturnType<typeof screen.getByRole>;
const isBox = (node: Host) => node.props.role === 'checkbox';
/**
 * Everything pressable in a list and every failure said in it, in the order shown: "[ ] name" or "[x] name" for a box,
 * the chip's name alone, "! text" for a failure under the row before it.
 */
const controls = (label: '살 것' | '산 것') => {
  const found = screen.queryByLabelText(label);
  if (!found) return null;
  const shown: string[] = [];
  const walk = (node: Host) => {
    if (isBox(node)) shown.push(`${node.props.accessibilityState.checked ? '[x]' : '[ ]'} ${node.props.accessibilityLabel}`);
    else if (node.props.accessibilityRole === 'button') shown.push(node.props.accessibilityLabel);
    else if (node.props.accessibilityRole === 'alert') shown.push(`! ${node.props.children}`);
    else for (const child of node.children) if (typeof child !== 'string') walk(child as Host);
  };
  walk(found);
  return shown;
};
type RowName = keyof typeof rows;
/** The rows named as `controls` lists them, with a failure said under one of them. */
const under = (names: RowName[], row: RowName, text: string) => names.flatMap((name) => (name === row ? [...rows[name], `! ${text}`] : rows[name]));
const box = (name: string, checked = false) => screen.getByRole('checkbox', { name, checked });
/** Every text a row shows, in order: the tick of a bought one, the name, the second line. */
const texts = (row: Host) => within(row).queryAllByText(/^/).map((node) => node.props.children);
/** The square drawn before a row's name. */
const square = (row: Host, title: string) => StyleSheet.flatten((within(row).getByText(title).parent!.parent!.children[0] as Host).props.style);
const chip = (name: string) => screen.getByRole('button', { name });
const field = () => screen.getByLabelText('살 것 적기');
const addButton = () => screen.getByRole('button', { name: '살 것 목록에 추가' });
const header = (name: string) => screen.queryByRole('header', { name });
const said = () => screen.queryAllByRole('status').map((node) => node.props.children);
const alerts = () => screen.queryAllByRole('alert').map((node) => node.props.children);
/** What the field says under itself after an add: the note beside its check mark. */
const underField = () => screen.queryAllByRole('status')
  .filter((node) => within(node.parent!).queryByText('✅', { includeHiddenElements: true })).map((node) => node.props.children);
/** The failure the field says under itself; it is also the field's hint. */
const fieldError = () => field().props.accessibilityHint;
const mocked = (command: unknown) => command as jest.Mock;
const requestIds = (command: unknown) => mocked(command).mock.calls.map(([, requestId]) => requestId);
/** Every box and every chip that sends a command: all of them wait together. */
const senders = () => [...screen.getAllByRole('checkbox'), ...screen.queryAllByRole('button', { name: /^목록에서 지우기: / })];
const offline = () => new TypeError('Network request failed');
const offlineText = '네트워크를 확인하고 다시 시도해 주세요.';

/*
 * A stand-in for the server: the list it would answer with, changed by the commands as the server changes it. A read
 * answers with the list as it was when the read began, also when the test holds the answer back.
 */
let server: ShoppingList;
let lines: number;
let holding: Promise<void> | null;
let letGo: () => void;
const holdReads = () => { holding = new Promise<void>((resolve) => { letGo = resolve; }); };
const releaseReads = () => act(async () => { holding = null; letGo(); });
/** The next call of a command waits until the test lets it through; it then does what the stand-in does. */
function pause(command: unknown) {
  const usual = mocked(command).getMockImplementation()!;
  const waiting = deferred<void>();
  mocked(command).mockImplementationOnce(async (...given: unknown[]) => { await waiting.promise; return usual(...given); });
  return () => act(async () => { waiting.resolve(); });
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  let requests = 0;
  jest.mocked(createShoppingRequestId).mockImplementation(() => `request-${++requests}`);
  jest.mocked(getStaples).mockResolvedValue(null);
  jest.mocked(getWaste).mockResolvedValue([]);
  server = everything();
  lines = 6;
  holding = null;
  jest.mocked(getShoppingList).mockImplementation(async () => {
    const answer = JSON.parse(JSON.stringify(server)) as ShoppingList;
    if (holding) await holding;
    return answer;
  });
  jest.mocked(addShoppingItem).mockImplementation(async ({ title }) => {
    const id = `s${++lines}`;
    server.items.push({ id, title, created_by: 'me-account' });
    return { id };
  });
  jest.mocked(buyShoppingItem).mockImplementation(async ({ itemId }) => {
    const line = server.items.find((entry) => entry.id === itemId)!;
    server.items = server.items.filter((entry) => entry !== line);
    server.bought.unshift({ id: line.id, title: line.title, consumable_id: null, bought_by: 'me-account', bought_at: hoursAgo(0) });
  });
  jest.mocked(buyConsumableSupply).mockImplementation(async ({ consumableId }) => {
    const part = server.supplies.find((entry) => entry.consumable_id === consumableId)!;
    server.supplies = server.supplies.filter((entry) => entry !== part);
    const id = `s${++lines}`;
    server.bought.unshift({ id, title: part.title, consumable_id: consumableId, bought_by: 'me-account', bought_at: hoursAgo(0) });
    return { id };
  });
  jest.mocked(returnShoppingItem).mockImplementation(async ({ itemId }) => {
    const line = server.bought.find((entry) => entry.id === itemId)!;
    server.bought = server.bought.filter((entry) => entry !== line);
    // A written line waits again where it was written, first here, under its writer; a part's consumable asks again.
    if (line.consumable_id === null) server.items.unshift({ id: line.id, title: line.title, created_by: 'dad-account' });
    else if (parts[line.consumable_id]) server.supplies.unshift(parts[line.consumable_id]);
  });
  jest.mocked(removeShoppingItem).mockImplementation(async ({ itemId }) => {
    server.items = server.items.filter((entry) => entry.id !== itemId);
  });
});
afterEach(() => { jest.restoreAllMocks(); });

test('the list shows what waits (the due consumables first, then the written lines) and what was bought this week', async () => {
  holdReads();
  await show(view());
  expect(screen.getByText('장보기 목록을 불러오고 있어요.')).toBeTruthy();
  expect(screen.queryByLabelText('살 것 적기')).toBeNull();
  expect(screen.queryAllByRole('checkbox')).toEqual([]);
  expect(screen.queryAllByRole('button')).toEqual([]);
  await releaseReads();
  expect(screen.queryByText('장보기 목록을 불러오고 있어요.')).toBeNull();
  expect(getShoppingList).toHaveBeenCalledTimes(1);
  expect(getShoppingList).toHaveBeenCalledWith('home');

  expect(field().props.placeholder).toBe('예: 우유 건전지 치즈');
  // Room for several names (S24-S).
  expect(field().props.maxLength).toBe(200);
  expect(addButton()).toBeDisabled();
  expect(header('살 것 4개')).toBeTruthy();
  expect(screen.getByText('교체일이 다가온 소모품은 자동으로 올라와요. 산 사람이 눌러서 표시해 주세요.')).toBeTruthy();
  // A part has its consumable beside it and the shops under it; the saved link only when there is one.
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.milk, ...rows.eggs]);
  expect(screen.getByLabelText('살 것').props.accessibilityRole).toBe('list');
  expect(header('산 것 (최근 7일)')).toBeTruthy();
  expect(screen.getByText('잘못 표시했으면 다시 눌러서 살 것으로 되돌려요.')).toBeTruthy();
  // What was bought is checked; a consumable's part leads to its consumable, a written line to nothing.
  expect(controls('산 것')).toEqual([...rows.rice, ...rows.bulb]);
  expect(screen.getByLabelText('산 것').props.accessibilityRole).toBe('list');
  expect(screen.queryByText(/까지 보여요/)).toBeNull();
  expect(screen.queryByText(/살 것이 없어요/)).toBeNull();
  expect(said()).toEqual([]);
  expect(alerts()).toEqual([]);
  expect(senders()).toHaveLength(8);
  for (const sender of senders()) expect(sender).not.toBeDisabled();

  // The box is drawn checked only for what was bought, and a bought name is struck through.
  expect(within(box(labels.rice, true)).getByText('✓', { includeHiddenElements: true })).toBeTruthy();
  expect(within(box(labels.milk)).queryByText('✓', { includeHiddenElements: true })).toBeNull();
  expect(StyleSheet.flatten(within(box(labels.rice, true)).getByText('쌀').props.style)).toMatchObject({ textDecorationLine: 'line-through' });
  expect(StyleSheet.flatten(within(box(labels.milk)).getByText('우유').props.style).textDecorationLine).toBeUndefined();
  expect(square(box(labels.rice, true), '쌀')).toMatchObject({ backgroundColor: colors.sage, borderColor: colors.sageText });
  expect(square(box(labels.milk), '우유')).toMatchObject({ backgroundColor: colors.surface, borderColor: colors.primary });
  expect(texts(box(labels.milk))).toEqual(['우유', '적은 사람: 아빠']);
  expect(texts(box(labels.rice, true))).toEqual(['쌀', '산 사람: 엄마 · 어제']);
  expect(texts(box(labels.bulb, true))).toEqual(['전구', '어제']);
  // Each row is as tall as a touch needs, and so is the chip beside it.
  expect(StyleSheet.flatten(box(labels.milk).props.style)).toMatchObject({ minHeight: 56 });
  expect(StyleSheet.flatten(chip('목록에서 지우기: 우유').props.style)).toMatchObject({ minHeight: 48 });
});

test('S24-Q each line has the picture of what it is, a bag when its name does not say, and is read as before', async () => {
  const kept = { ...rice(), id: 's7', title: '시금치 한 단', stored: true };
  server = list({ supplies: [brush, filter], items: [milk, { ...eggs, title: '대파' }], bought: [rice(), bulb(), kept] });
  await show(view());
  await waitFor(() => expect(box(labels.milk)).toBeTruthy());
  const pictureOf = (row: Host) => {
    const drawn = within(row).queryAllByTestId(/^food-/, { includeHiddenElements: true }).map((node) => node.props.testID);
    // The tick of a bought line is no picture.
    return [...drawn, ...within(row).queryAllByText(/^\p{Extended_Pictographic}/u, { includeHiddenElements: true }).map((node) => node.props.children)];
  };
  expect(screen.getAllByRole('checkbox').map(pictureOf)).toEqual([['🪥'], ['🛍️'], ['🥛'], ['food-scallion'], ['🌾'], ['💡'], ['food-spinach']]);
  // Words alone are read, and shown to a screen reader.
  expect(texts(box(labels.milk))).toEqual(['우유', '적은 사람: 아빠']);
});

test('with nothing to buy the list says so; the bought lines and their note show only when there are some', async () => {
  server = list();
  const shown = await show(view());
  expect(await screen.findByText('살 것이 없어요. 필요한 것이 생기면 위에 적어 주세요.')).toBeTruthy();
  expect(header('살 것')).toBeTruthy();
  expect(controls('살 것')).toBeNull();
  expect(header('산 것 (최근 7일)')).toBeNull();
  expect(controls('산 것')).toBeNull();
  expect(screen.queryByText('잘못 표시했으면 다시 눌러서 살 것으로 되돌려요.')).toBeNull();
  expect(field()).toBeTruthy();

  // Only bought lines: still nothing to buy. Thirty of them is all the server lists, and the screen says so.
  const many = (count: number) => Array.from({ length: count }, (_, index): BoughtItem => ({ ...rice(), id: `b${index}`, title: `산 것 ${index}` }));
  server = list({ bought: many(29) });
  await shown.rerender(wrap(view({ refreshSignal: 1 })));
  await waitFor(() => expect(controls('산 것')).toHaveLength(29));
  expect(screen.getByText('살 것이 없어요. 필요한 것이 생기면 위에 적어 주세요.')).toBeTruthy();
  expect(header('살 것')).toBeTruthy();
  expect(screen.queryByText(/까지 보여요/)).toBeNull();
  server = list({ bought: many(30) });
  await shown.rerender(wrap(view({ refreshSignal: 2 })));
  expect(await screen.findByText('최근에 산 것 30개까지 보여요.')).toBeTruthy();
  expect(controls('산 것')).toHaveLength(30);

  // One part or one line is counted, and nothing bought leaves the second card out.
  server = list({ supplies: [brush] });
  await shown.rerender(wrap(view({ refreshSignal: 3 })));
  await waitFor(() => expect(header('살 것 1개')).toBeTruthy());
  expect(controls('살 것')).toEqual(rows.brush);
  expect(screen.queryByText('살 것이 없어요. 필요한 것이 생기면 위에 적어 주세요.')).toBeNull();
  expect(header('산 것 (최근 7일)')).toBeNull();
  server = list({ items: [milk] });
  await shown.rerender(wrap(view({ refreshSignal: 4 })));
  await waitFor(() => expect(controls('살 것')).toEqual(rows.milk));
  expect(header('살 것 1개')).toBeTruthy();
  // A line whose writer left the household has no second line.
  server = list({ items: [{ ...milk, created_by: null }] });
  await shown.rerender(wrap(view({ refreshSignal: 5 })));
  await waitFor(() => expect(controls('살 것')).toEqual(['[ ] 우유 샀어요', '목록에서 지우기: 우유']));
  expect(screen.queryByText(/적은 사람/)).toBeNull();
  // Not an empty one either: it would take a line's room under the name.
  expect(texts(box('우유 샀어요'))).toEqual(['우유']);
});

test('a line is written down: it shows at the end at once, the field empties for the next one, and the list is read again', async () => {
  server = list({ items: [milk] });
  await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.milk })).toBeTruthy();
  const letThrough = pause(addShoppingItem);
  holdReads();

  await fireEvent.changeText(field(), '  건전지 AA ');
  expect(addButton()).not.toBeDisabled();
  await fireEvent.press(addButton());
  // The name is sent as it is kept, with a request of its own.
  expect(addShoppingItem).toHaveBeenCalledTimes(1);
  expect(addShoppingItem).toHaveBeenCalledWith({ householdId: 'home', title: '건전지 AA' }, 'request-1');
  // While it is sent nothing else is: the add button and every box wait, and a second press sends nothing.
  expect(addButton()).toBeDisabled();
  for (const sender of senders()) expect(sender).toBeDisabled();
  await fireEvent.press(addButton());
  await fireEvent(field(), 'submitEditing');
  await fireEvent.press(screen.getByRole('checkbox', { name: labels.milk }));
  expect(addShoppingItem).toHaveBeenCalledTimes(1);
  expect(buyShoppingItem).not.toHaveBeenCalled();
  expect(getShoppingList).toHaveBeenCalledTimes(1);
  expect(said()).toEqual([]);
  expect(controls('살 것')).toEqual(rows.milk);

  // Someone else writes a line down just before this one is stored.
  server.items.push(juice);
  await letThrough();
  // At once, before the list is read again: the new line is the last one, written by me.
  expect(getShoppingList).toHaveBeenCalledTimes(2);
  expect(controls('살 것')).toEqual([...rows.milk, '[ ] 건전지 AA 샀어요, 적은 사람: 나', '목록에서 지우기: 건전지 AA']);
  expect(header('살 것 2개')).toBeTruthy();
  expect(said()).toEqual(['살 것에 적었어요: 건전지 AA']);
  // Under the field, where the next line is typed.
  expect(underField()).toEqual(['살 것에 적었어요: 건전지 AA']);
  expect(alerts()).toEqual([]);
  expect(field().props.value).toBe('');
  expect(addButton()).toBeDisabled();
  for (const sender of senders()) expect(sender).not.toBeDisabled();

  // The list read after it is the household's: what the other one wrote shows too, and the note stays.
  await releaseReads();
  expect(controls('살 것')).toEqual([...rows.milk, ...rows.juice, '[ ] 건전지 AA 샀어요, 적은 사람: 나', '목록에서 지우기: 건전지 AA']);
  expect(header('살 것 3개')).toBeTruthy();
  expect(said()).toEqual(['살 것에 적었어요: 건전지 AA']);

  // Typing the next line takes the note about the last one away; the done key adds as the button does.
  await fireEvent.changeText(field(), '휴지');
  expect(said()).toEqual([]);
  await fireEvent(field(), 'submitEditing');
  await waitFor(() => expect(said()).toEqual(['살 것에 적었어요: 휴지']));
  // Each line is a request of its own, and each is followed by one read.
  expect(jest.mocked(addShoppingItem).mock.calls).toEqual([
    [{ householdId: 'home', title: '건전지 AA' }, 'request-1'], [{ householdId: 'home', title: '휴지' }, 'request-2'],
  ]);
  await waitFor(() => expect(controls('살 것')).toHaveLength(8));
  expect(getShoppingList).toHaveBeenCalledTimes(3);
  // The same name once more is not the second request sent again: the server says it is already there.
  jest.mocked(addShoppingItem).mockRejectedValueOnce({ code: 'PT409', message: 'ALREADY_LISTED' });
  await fireEvent.changeText(field(), '휴지');
  await fireEvent.press(addButton());
  await waitFor(() => expect(alerts()).toEqual(['이미 살 것에 있어요.']));
  expect(fieldError()).toBe('이미 살 것에 있어요.');
  expect(requestIds(addShoppingItem)).toEqual(['request-1', 'request-2', 'request-3']);
});

test('a name typed while the last one is saved stays, and an answer without the new id leaves the list to the next read', async () => {
  server = list({ items: [milk] });
  await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.milk })).toBeTruthy();
  const sending = deferred<{ id: string }>();
  jest.mocked(addShoppingItem).mockReturnValueOnce(sending.promise);
  holdReads();
  await fireEvent.changeText(field(), '건전지');
  await fireEvent.press(addButton());
  await fireEvent.changeText(field(), '건전지 그리고 전구');
  server.items.push({ id: 's9', title: '건전지', created_by: 'me-account' });
  await act(async () => { sending.resolve({ id: '' }); });
  expect(field().props.value).toBe('건전지 그리고 전구');
  expect(said()).toEqual(['살 것에 적었어요: 건전지']);
  // Nothing to show it by yet: the list is as it was until it is read again.
  expect(controls('살 것')).toEqual(rows.milk);
  expect(getShoppingList).toHaveBeenCalledTimes(2);
  await releaseReads();
  expect(controls('살 것')).toEqual([...rows.milk, '[ ] 건전지 샀어요, 적은 사람: 나', '목록에서 지우기: 건전지']);

  // Typed back to the saved name with blanks around it: still that name, so it empties.
  const letThrough = pause(addShoppingItem);
  await fireEvent.changeText(field(), '전구');
  await fireEvent.press(addButton());
  await fireEvent.changeText(field(), ' 전구  ');
  await letThrough();
  expect(field().props.value).toBe('');
  expect(said()).toEqual(['살 것에 적었어요: 전구']);
});

test('a line that cannot be kept is said under the field and nothing is sent; a refusal from the server is said there too', async () => {
  server = list({ items: [milk] });
  await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.milk })).toBeTruthy();
  await fireEvent.changeText(field(), '우유\t두 팩');
  await fireEvent.press(addButton());
  expect(alerts()).toEqual(['살 것은 한 줄로 적어 주세요.']);
  expect(fieldError()).toBe('살 것은 한 줄로 적어 주세요.');
  expect(addShoppingItem).not.toHaveBeenCalled();
  expect(getShoppingList).toHaveBeenCalledTimes(1);
  expect(field().props.value).toBe('우유\t두 팩');
  // Nothing was sent, so nothing waits.
  expect(addButton()).not.toBeDisabled();
  for (const sender of senders()) expect(sender).not.toBeDisabled();
  // Typing takes the remark away.
  await fireEvent.changeText(field(), '우유 두 팩');
  expect(alerts()).toEqual([]);
  expect(fieldError()).toBeUndefined();

  // Already waiting (someone else wrote it meanwhile): said, the name stays, and the list is read again.
  jest.mocked(addShoppingItem).mockRejectedValueOnce({ code: 'PT409', message: 'ALREADY_LISTED' });
  server.items.push({ id: 's5', title: '우유 두 팩', created_by: 'mom-account' });
  await fireEvent.press(addButton());
  await waitFor(() => expect(alerts()).toEqual(['이미 살 것에 있어요.']));
  expect(said()).toEqual([]);
  expect(field().props.value).toBe('우유 두 팩');
  await waitFor(() => expect(controls('살 것')).toEqual([...rows.milk, '[ ] 우유 두 팩 샀어요, 적은 사람: 엄마', '목록에서 지우기: 우유 두 팩']));
  expect(getShoppingList).toHaveBeenCalledTimes(2);
  // Pressed again it is a new request: the first one was answered.
  jest.mocked(addShoppingItem).mockRejectedValueOnce({ code: 'PT409', message: 'LIST_FULL' });
  await fireEvent.press(addButton());
  await waitFor(() => expect(alerts()).toEqual(['살 것은 100개까지 둘 수 있어요. 산 것을 표시하거나 지운 뒤에 다시 시도해 주세요.']));
  expect(requestIds(addShoppingItem)).toEqual(['request-1', 'request-2']);
  await waitFor(() => expect(getShoppingList).toHaveBeenCalledTimes(3));

  // The network failed: nobody knows whether it was written, so the same request goes again and the server answers it once.
  jest.mocked(addShoppingItem).mockRejectedValueOnce(offline());
  await fireEvent.press(addButton());
  await waitFor(() => expect(alerts()).toEqual([offlineText]));
  expect(fieldError()).toBe(offlineText);
  expect(getShoppingList).toHaveBeenCalledTimes(3);
  expect(field().props.value).toBe('우유 두 팩');
  await waitFor(() => expect(addButton()).not.toBeDisabled());
  server.items = [milk];
  await fireEvent.press(addButton());
  await waitFor(() => expect(said()).toEqual(['살 것에 적었어요: 우유 두 팩']));
  expect(alerts()).toEqual([]);
  expect(requestIds(addShoppingItem)).toEqual(['request-1', 'request-2', 'request-3', 'request-3']);
  // Another name after a failure is another request.
  jest.mocked(addShoppingItem).mockRejectedValueOnce(offline());
  await fireEvent.changeText(field(), '달걀');
  await fireEvent.press(addButton());
  await waitFor(() => expect(alerts()).toEqual([offlineText]));
  await waitFor(() => expect(addButton()).not.toBeDisabled());
  await fireEvent.changeText(field(), '달걀 한 판');
  await fireEvent.press(addButton());
  await waitFor(() => expect(said()).toEqual(['살 것에 적었어요: 달걀 한 판']));
  expect(requestIds(addShoppingItem)).toEqual(['request-1', 'request-2', 'request-3', 'request-3', 'request-4', 'request-5']);
});

test('whoever bought a written line checks it: it moves to what was bought at once, under my name and today', async () => {
  await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.milk })).toBeTruthy();
  const letThrough = pause(buyShoppingItem);
  holdReads();
  await fireEvent.press(box(labels.milk));
  expect(buyShoppingItem).toHaveBeenCalledTimes(1);
  expect(buyShoppingItem).toHaveBeenCalledWith({ householdId: 'home', itemId: 's1' }, 'request-1');
  // One command at a time: every box and every way to take a line off waits, and a press on another sends nothing.
  expect(senders()).toHaveLength(8);
  for (const sender of senders()) expect(sender).toBeDisabled();
  for (const sender of senders()) expect(StyleSheet.flatten(sender.props.style)).toMatchObject({ opacity: 0.45 });
  expect(addButton()).toBeDisabled();
  await fireEvent.press(screen.getByRole('checkbox', { name: labels.eggs }));
  await fireEvent.press(screen.getByRole('checkbox', { name: labels.filter }));
  await fireEvent.press(screen.getByRole('checkbox', { name: labels.rice }));
  await fireEvent.press(chip('목록에서 지우기: 달걀'));
  expect(buyShoppingItem).toHaveBeenCalledTimes(1);
  expect(buyConsumableSupply).not.toHaveBeenCalled();
  expect(returnShoppingItem).not.toHaveBeenCalled();
  expect(removeShoppingItem).not.toHaveBeenCalled();
  // The ways out of the screen do not wait for it.
  expect(chip('소모품 보기: 정수기 필터')).not.toBeDisabled();
  expect(chip('쿠팡에서 최저가 검색: 칫솔')).not.toBeDisabled();
  expect(chip('구매 링크 열기: 정수기 필터')).not.toBeDisabled();
  expect(chip('소모품 보기: 전구')).not.toBeDisabled();
  // The line still waits while nobody knows whether it was bought.
  expect(box(labels.milk)).toBeTruthy();
  expect(said()).toEqual([]);
  expect(getShoppingList).toHaveBeenCalledTimes(1);

  await letThrough();
  // At once, before the list is read again.
  expect(getShoppingList).toHaveBeenCalledTimes(2);
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.eggs]);
  expect(controls('산 것')).toEqual([`[x] ${labels.mine('우유')}`, ...rows.rice, ...rows.bulb]);
  expect(header('살 것 3개')).toBeTruthy();
  expect(said()).toEqual(['샀어요: 우유']);
  // Said above the lists: it is not the field's note.
  expect(underField()).toEqual([]);
  expect(alerts()).toEqual([]);
  for (const sender of senders()) expect(sender).not.toBeDisabled();
  for (const sender of senders()) expect(StyleSheet.flatten(sender.props.style).opacity).toBeUndefined();

  // Without waiting for the list the next one can be bought, as a new request. What the last one answered goes as
  // soon as the next is sent: left there, it would read as the answer to this press.
  const letEggsThrough = pause(buyShoppingItem);
  await fireEvent.press(box(labels.eggs));
  expect(said()).toEqual([]);
  await letEggsThrough();
  expect(said()).toEqual(['샀어요: 달걀']);
  expect(jest.mocked(buyShoppingItem).mock.calls).toEqual([
    [{ householdId: 'home', itemId: 's1' }, 'request-1'], [{ householdId: 'home', itemId: 's2' }, 'request-2'],
  ]);
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter]);
  expect(controls('산 것')).toEqual([`[x] ${labels.mine('달걀')}`, `[x] ${labels.mine('우유')}`, ...rows.rice, ...rows.bulb]);
  expect(header('살 것 2개')).toBeTruthy();
  expect(getShoppingList).toHaveBeenCalledTimes(3);
  // The household's list says the same.
  await releaseReads();
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter]);
  expect(controls('산 것')).toEqual([`[x] ${labels.mine('달걀')}`, `[x] ${labels.mine('우유')}`, ...rows.rice, ...rows.bulb]);
  expect(getShoppingList).toHaveBeenCalledTimes(3);
});

test('a read that began before a command, or arrives while it is on its way, never takes back what the command did', async () => {
  const shown = await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.milk })).toBeTruthy();
  const second = deferred<ShoppingList>();
  const third = deferred<ShoppingList>();
  jest.mocked(getShoppingList).mockReturnValueOnce(second.promise).mockReturnValueOnce(third.promise);
  await fireEvent.press(box(labels.milk));
  await waitFor(() => expect(said()).toEqual(['샀어요: 우유']));
  await fireEvent.press(box(labels.eggs));
  await waitFor(() => expect(said()).toEqual(['샀어요: 달걀']));
  expect(getShoppingList).toHaveBeenCalledTimes(3);
  // The read after the milk answers late, with the eggs still waiting: it is not shown.
  const milkBought: BoughtItem = { id: 's1', title: '우유', consumable_id: null, bought_by: 'me-account', bought_at: hoursAgo(0) };
  await act(async () => { second.resolve(list({ supplies: [brush, filter], items: [eggs], bought: [milkBought, rice(), bulb()] })); });
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter]);
  expect(controls('산 것')).toEqual([`[x] ${labels.mine('달걀')}`, `[x] ${labels.mine('우유')}`, ...rows.rice, ...rows.bulb]);
  // The read after the eggs is the household's list: the juice someone else wrote shows.
  await act(async () => { third.resolve(list({ supplies: [brush, filter], items: [juice], bought: [{ ...milkBought, id: 's2', title: '달걀' }, milkBought] })); });
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.juice]);
  expect(controls('산 것')).toEqual([`[x] ${labels.mine('달걀')}`, `[x] ${labels.mine('우유')}`]);

  // The screen is shown again while a command is on its way, and that read answers first: what the command did is
  // put on the newer list, not on the one the press saw.
  server.items = [juice, milk];
  const letThrough = pause(buyShoppingItem);
  await fireEvent.press(box(labels.juice));
  expect(buyShoppingItem).toHaveBeenLastCalledWith({ householdId: 'home', itemId: 's5' }, 'request-3');
  const focus = deferred<ShoppingList>();
  jest.mocked(getShoppingList).mockReturnValueOnce(focus.promise);
  await shown.rerender(wrap(view({ refreshSignal: 1 })));
  expect(getShoppingList).toHaveBeenCalledTimes(4);
  await act(async () => { focus.resolve(list({ supplies: [brush], items: [juice, milk], bought: [] })); });
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.juice, ...rows.milk]);
  expect(controls('산 것')).toBeNull();
  for (const sender of senders()) expect(sender).toBeDisabled();
  const last = deferred<ShoppingList>();
  jest.mocked(getShoppingList).mockReturnValueOnce(last.promise);
  await letThrough();
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.milk]);
  expect(controls('산 것')).toEqual([`[x] ${labels.mine('주스')}`]);
  expect(getShoppingList).toHaveBeenCalledTimes(5);
  for (const sender of senders()) expect(sender).not.toBeDisabled();
  // What it answered belonged to the visit it was pressed in.
  expect(said()).toEqual([]);
  await act(async () => { last.resolve(list({ items: [milk] })); });
  expect(controls('살 것')).toEqual(rows.milk);
});

test('a consumable\'s part is bought for the round shown; its mark can be put back and the consumable asks again', async () => {
  const onOpenConsumable = jest.fn();
  await show(view({ onOpenConsumable }));
  expect(await screen.findByRole('checkbox', { name: labels.filter })).toBeTruthy();
  holdReads();
  await fireEvent.press(box(labels.filter));
  await waitFor(() => expect(said()).toEqual(['샀어요: 정수기 필터. 바꾼 뒤에는 소모품에서 교체 완료를 눌러 주세요.']));
  expect(buyConsumableSupply).toHaveBeenCalledTimes(1);
  expect(buyConsumableSupply).toHaveBeenCalledWith({ householdId: 'home', consumableId: 'c1', round: 2 }, 'request-1');
  expect(buyShoppingItem).not.toHaveBeenCalled();
  // The part and its shops leave what is to buy; the other part stays. The mark heads what was bought and leads to its consumable.
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.milk, ...rows.eggs]);
  expect(controls('산 것')).toEqual([`[x] ${labels.mine('정수기 필터')}`, '소모품 보기: 정수기 필터', ...rows.rice, ...rows.bulb]);
  expect(header('살 것 3개')).toBeTruthy();
  await fireEvent.press(chip('소모품 보기: 정수기 필터'));
  await fireEvent.press(chip('소모품 보기: 전구'));
  await fireEvent.press(chip('소모품 보기: 칫솔'));
  expect(onOpenConsumable.mock.calls).toEqual([['c1'], ['c9'], ['c2']]);

  // Put back at once: by the id the server gave the mark. It leaves what was bought; the consumable comes back with the next read.
  await fireEvent.press(box(labels.mine('정수기 필터'), true));
  await waitFor(() => expect(said()).toEqual(['다시 살 것으로 옮겼어요: 정수기 필터']));
  expect(returnShoppingItem).toHaveBeenCalledTimes(1);
  expect(returnShoppingItem).toHaveBeenCalledWith({ householdId: 'home', itemId: 's7' }, 'request-2');
  expect(controls('산 것')).toEqual([...rows.rice, ...rows.bulb]);
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.milk, ...rows.eggs]);
  expect(header('살 것 3개')).toBeTruthy();
  expect(getShoppingList).toHaveBeenCalledTimes(3);
  await releaseReads();
  expect(controls('살 것')).toEqual([...rows.filter, ...rows.brush, ...rows.milk, ...rows.eggs]);
  expect(header('살 것 4개')).toBeTruthy();

  // An answer without the mark's id: nothing to put back by, so the list waits for the next read.
  jest.mocked(buyConsumableSupply).mockResolvedValueOnce({ id: '' });
  server.supplies = [filter];
  server.bought = [{ id: 's20', title: '칫솔', consumable_id: 'c2', bought_by: 'me-account', bought_at: hoursAgo(0) }, ...server.bought];
  holdReads();
  await fireEvent.press(box(labels.brush));
  await waitFor(() => expect(said()).toEqual(['샀어요: 칫솔. 바꾼 뒤에는 소모품에서 교체 완료를 눌러 주세요.']));
  expect(buyConsumableSupply).toHaveBeenLastCalledWith({ householdId: 'home', consumableId: 'c2', round: 1 }, 'request-3');
  expect(controls('살 것')).toEqual([...rows.filter, ...rows.brush, ...rows.milk, ...rows.eggs]);
  expect(controls('산 것')).toEqual([...rows.rice, ...rows.bulb]);
  await releaseReads();
  expect(controls('살 것')).toEqual([...rows.filter, ...rows.milk, ...rows.eggs]);
  expect(controls('산 것')).toEqual([`[x] ${labels.mine('칫솔')}`, '소모품 보기: 칫솔', ...rows.rice, ...rows.bulb]);
});

test('a bought line is put back and a waiting line is taken off, each showing at once', async () => {
  await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.rice, checked: true })).toBeTruthy();
  holdReads();
  await fireEvent.press(box(labels.rice, true));
  await waitFor(() => expect(said()).toEqual(['다시 살 것으로 옮겼어요: 쌀']));
  expect(returnShoppingItem).toHaveBeenCalledTimes(1);
  expect(returnShoppingItem).toHaveBeenCalledWith({ householdId: 'home', itemId: 's3' }, 'request-1');
  expect(buyShoppingItem).not.toHaveBeenCalled();
  // It waits again as the last line; who wrote it is not known yet.
  expect(controls('산 것')).toEqual(rows.bulb);
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.milk, ...rows.eggs, '[ ] 쌀 샀어요', '목록에서 지우기: 쌀']);
  expect(header('살 것 5개')).toBeTruthy();
  // The list read after it says where it is and who wrote it.
  await releaseReads();
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, '[ ] 쌀 샀어요, 적은 사람: 아빠', '목록에서 지우기: 쌀', ...rows.milk, ...rows.eggs]);
  expect(header('살 것 5개')).toBeTruthy();

  // Taken off: by the same id, as another command.
  holdReads();
  await fireEvent.press(chip('목록에서 지우기: 쌀'));
  await waitFor(() => expect(said()).toEqual(['목록에서 지웠어요: 쌀']));
  expect(removeShoppingItem).toHaveBeenCalledTimes(1);
  expect(removeShoppingItem).toHaveBeenCalledWith({ householdId: 'home', itemId: 's3' }, 'request-2');
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.milk, ...rows.eggs]);
  expect(header('살 것 4개')).toBeTruthy();
  await fireEvent.press(chip('목록에서 지우기: 우유'));
  await waitFor(() => expect(said()).toEqual(['목록에서 지웠어요: 우유']));
  expect(removeShoppingItem).toHaveBeenLastCalledWith({ householdId: 'home', itemId: 's1' }, 'request-3');
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.eggs]);
  expect(controls('산 것')).toEqual(rows.bulb);
  // The last bought line put back leaves the second card out. A part is not a written line: it does not wait as one.
  await fireEvent.press(box(labels.bulb, true));
  await waitFor(() => expect(said()).toEqual(['다시 살 것으로 옮겼어요: 전구']));
  expect(returnShoppingItem).toHaveBeenLastCalledWith({ householdId: 'home', itemId: 's4' }, 'request-4');
  expect(header('산 것 (최근 7일)')).toBeNull();
  expect(controls('산 것')).toBeNull();
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.eggs]);
  expect(header('살 것 3개')).toBeTruthy();
  await releaseReads();
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.eggs]);
  expect(controls('산 것')).toBeNull();
  expect(buyShoppingItem).not.toHaveBeenCalled();
  expect(buyConsumableSupply).not.toHaveBeenCalled();
});

test('S24-B food that was bought goes in the fridge from its row, once, without being typed again', async () => {
  const bread = (): BoughtItem => ({ ...rice(), id: 's8', title: '식빵', stored: true });
  server = list({ bought: [{ ...rice(), stored: false }, bread(), bulb()] });
  jest.mocked(addFridgeItem).mockImplementation(async ({ shoppingItemId }) => {
    server.bought = server.bought.map((line) => (line.id === shoppingItemId ? { ...line, stored: true } : line));
    return null;
  });
  await show(view());
  expect(await screen.findByText('잘못 표시했으면 다시 눌러서 살 것으로 되돌려요. 먹을 것은 냉장고에 넣어 두세요.')).toBeTruthy();
  // Offered for what is not in yet: neither for what is, nor for a consumable's part.
  const breadIn = '식빵 샀어요, 산 사람: 엄마 · 어제 · 냉장고에 넣음';
  expect(controls('산 것')).toEqual([`[x] ${labels.rice}`, '냉장고에 넣기: 쌀', `[x] ${breadIn}`, ...rows.bulb]);
  await fireEvent.press(chip('냉장고에 넣기: 쌀'));
  const form = () => within(screen.getByLabelText('쌀 냉장고에 넣기'));
  expect(form().getByLabelText('이름').props.value).toBe('쌀');
  // S24-J-A: where its name says it goes.
  expect(form().getByRole('radio', { name: '🥫 실온' }).props.accessibilityState).toMatchObject({ checked: true });
  await fireEvent.press(chip('쌀 냉장고에 넣기 취소'));
  expect(screen.queryByLabelText('쌀 냉장고에 넣기')).toBeNull();
  expect(addFridgeItem).not.toHaveBeenCalled();

  await fireEvent.press(chip('냉장고에 넣기: 쌀'));
  await fireEvent.changeText(form().getByLabelText('이름'), '햅쌀');
  await fireEvent.press(form().getByRole('radio', { name: '❄️ 냉동' }));
  // Failed on the way: said under the row, the form stays, and the same request goes again.
  jest.mocked(addFridgeItem).mockRejectedValueOnce(offline());
  await fireEvent.press(chip('냉장고에 넣기'));
  await waitFor(() => expect(alerts()).toEqual([offlineText]));
  expect(form().getByLabelText('이름').props.value).toBe('햅쌀');
  holdReads();
  await fireEvent.press(chip('냉장고에 넣기'));
  await waitFor(() => expect(said()).toEqual(['냉장고에 넣었어요: 햅쌀']));
  // Shown at once, before the list is read again.
  expect(controls('산 것')?.[0]).toBe(`[x] ${labels.rice} · 냉장고에 넣음`);
  await releaseReads();
  const input = { householdId: 'home', shoppingItemId: 's3', title: '햅쌀', place: 'FREEZER', useBy: null, suggested: false, boughtOn: householdToday(new Date(rice().bought_at)) };
  expect(jest.mocked(addFridgeItem).mock.calls).toEqual([[input, 'request-1'], [input, 'request-1']]);
  // The line keeps the name it was bought under and says where it went.
  expect(screen.queryByLabelText('쌀 냉장고에 넣기')).toBeNull();
  expect(controls('산 것')).toEqual([`[x] ${labels.rice} · 냉장고에 넣음`, `[x] ${breadIn}`, ...rows.bulb]);
  expect(screen.getByText('잘못 표시했으면 다시 눌러서 살 것으로 되돌려요.')).toBeTruthy();
});

test('S24-B food someone else put in first is said in the fridge\'s words, and a line put back takes its form with it', async () => {
  server = list({ bought: [{ ...rice(), stored: false }] });
  await show(view());
  await fireEvent.press(await screen.findByRole('button', { name: '냉장고에 넣기: 쌀' }));
  jest.mocked(addFridgeItem).mockImplementationOnce(async () => {
    server.bought = [{ ...rice(), stored: true }];
    throw { code: 'PT409', message: 'ALREADY_STORED' };
  });
  await fireEvent.press(chip('냉장고에 넣기'));
  await waitFor(() => expect(alerts()).toEqual(['다른 가족이 먼저 냉장고에 넣었어요.']));
  await waitFor(() => expect(controls('산 것')).toEqual([`[x] ${labels.rice} · 냉장고에 넣음`, '! 다른 가족이 먼저 냉장고에 넣었어요.']));
  expect(getShoppingList).toHaveBeenCalledTimes(2);

  server = list({ bought: [{ ...rice(), stored: false }] });
  await screen.rerender(wrap(view({ refreshSignal: 1 })));
  await fireEvent.press(await screen.findByRole('button', { name: '냉장고에 넣기: 쌀' }));
  await fireEvent.press(box(labels.rice, true));
  await waitFor(() => expect(said()).toEqual(['다시 살 것으로 옮겼어요: 쌀']));
  expect(screen.queryByLabelText('쌀 냉장고에 넣기')).toBeNull();
  // Bought again it can be put in again, and the form is not open by itself.
  await fireEvent.press(screen.getByRole('checkbox', { name: /^쌀 샀어요/, checked: false }));
  server.bought = server.bought.map((line) => ({ ...line, stored: false }));
  await screen.rerender(wrap(view({ refreshSignal: 2 })));
  expect(await screen.findByRole('button', { name: '냉장고에 넣기: 쌀' })).toBeTruthy();
  expect(screen.queryByLabelText('쌀 냉장고에 넣기')).toBeNull();
});

test('a command someone else was first with is explained and the list is read again; the next press is a new request', async () => {
  await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.milk })).toBeTruthy();
  const refusals: [() => Host, unknown, { code: string; message: string }, string, RowName][] = [
    [() => box(labels.milk), buyShoppingItem, { code: 'PT409', message: 'ALREADY_BOUGHT' }, '다른 가족이 먼저 샀다고 표시했어요. 목록을 새로 확인해 주세요.', 'milk'],
    [() => box(labels.filter), buyConsumableSupply, { code: 'PT409', message: 'ROUND_CHANGED' }, '그사이 소모품을 교체했어요. 목록을 새로 확인해 주세요.', 'filter'],
    [() => box(labels.rice, true), returnShoppingItem, { code: 'PT409', message: 'NOT_BOUGHT' }, '이미 살 것으로 돌아가 있어요. 목록을 새로 확인해 주세요.', 'rice'],
    [() => chip('목록에서 지우기: 달걀'), removeShoppingItem, { code: 'PT404', message: 'NOT_FOUND' }, '목록에 없는 항목이에요. 이미 지워졌어요.', 'eggs'],
  ];
  let reads = 1;
  for (const [control, command, refusal, text, row] of refusals) {
    mocked(command).mockRejectedValueOnce(refusal);
    holdReads();
    await fireEvent.press(control());
    await waitFor(() => expect(alerts()).toEqual([text]));
    expect(said()).toEqual([]);
    reads += 1;
    expect(getShoppingList).toHaveBeenCalledTimes(reads);
    // Nothing was done here: the list stays as it is until the one read again says what the others did. The reason is
    // said under the row that was pressed, where the eyes are: a list is longer than the screen. It is not the field's.
    expect(controls('살 것')).toEqual(under(['brush', 'filter', 'milk', 'eggs'], row, text));
    expect(controls('산 것')).toEqual(under(['rice', 'bulb'], row, text));
    expect(fieldError()).toBeUndefined();
    for (const sender of senders()) expect(sender).not.toBeDisabled();
    // The list read again still has the row here, so the reason stays under it.
    await releaseReads();
    expect(controls('살 것')).toEqual(under(['brush', 'filter', 'milk', 'eggs'], row, text));
    expect(controls('산 것')).toEqual(under(['rice', 'bulb'], row, text));
  }
  // The same press again is not the refused request sent twice.
  await fireEvent.press(box(labels.milk));
  await waitFor(() => expect(said()).toEqual(['샀어요: 우유']));
  expect(alerts()).toEqual([]);
  expect(requestIds(buyShoppingItem)).toEqual(['request-1', 'request-5']);
  expect(requestIds(buyConsumableSupply)).toEqual(['request-2']);
  expect(requestIds(returnShoppingItem)).toEqual(['request-3']);
  expect(requestIds(removeShoppingItem)).toEqual(['request-4']);

  // Someone else did buy the eggs. The reason is under the row while it is there; once the list read again has moved
  // the row away, it is said above the lists.
  await waitFor(() => expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.eggs]));
  server.items = [];
  server.bought.unshift({ id: 's2', title: '달걀', consumable_id: null, bought_by: 'mom-account', bought_at: hoursAgo(0) });
  jest.mocked(buyShoppingItem).mockRejectedValueOnce({ code: 'PT409', message: 'ALREADY_BOUGHT' });
  holdReads();
  await fireEvent.press(box(labels.eggs));
  await waitFor(() => expect(alerts()).toEqual(['다른 가족이 먼저 샀다고 표시했어요. 목록을 새로 확인해 주세요.']));
  expect(controls('살 것')).toEqual(under(['brush', 'filter', 'eggs'], 'eggs', '다른 가족이 먼저 샀다고 표시했어요. 목록을 새로 확인해 주세요.'));
  await releaseReads();
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter]);
  expect(controls('산 것')).toEqual(['[x] 달걀 샀어요, 산 사람: 엄마 · 오늘', `[x] ${labels.mine('우유')}`, ...rows.rice, ...rows.bulb]);
  expect(alerts()).toEqual(['다른 가족이 먼저 샀다고 표시했어요. 목록을 새로 확인해 주세요.']);
  expect(fieldError()).toBeUndefined();
  expect(said()).toEqual([]);
});

test('a command that failed on the way can be sent again as the same request; another line or another command is a new one', async () => {
  await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.milk })).toBeTruthy();
  jest.mocked(buyShoppingItem).mockRejectedValueOnce(offline());
  await fireEvent.press(box(labels.milk));
  await waitFor(() => expect(alerts()).toEqual([offlineText]));
  // Nobody knows whether it was bought: the list stays as it is and is not read again. The reason is under the row.
  expect(said()).toEqual([]);
  expect(controls('살 것')).toEqual(under(['brush', 'filter', 'milk', 'eggs'], 'milk', offlineText));
  expect(fieldError()).toBeUndefined();
  // It is read out when it appears, without taking over what is being read.
  expect(screen.getByRole('alert')).toHaveProp('accessibilityLiveRegion', 'polite');
  await waitFor(() => expect(box(labels.milk)).not.toBeDisabled());
  expect(getShoppingList).toHaveBeenCalledTimes(1);
  // Typing the next line leaves it: it is about that row, not about what is written.
  await fireEvent.changeText(field(), '휴지');
  expect(controls('살 것')).toEqual(under(['brush', 'filter', 'milk', 'eggs'], 'milk', offlineText));
  await fireEvent.changeText(field(), '');

  // Taking the same line off is another command, though it names the same line: its own request. While it is on its
  // way the reason of the last one is gone: it is not this command's.
  const sending = deferred<void>();
  jest.mocked(removeShoppingItem).mockReturnValueOnce(sending.promise);
  await fireEvent.press(chip('목록에서 지우기: 우유'));
  expect(removeShoppingItem).toHaveBeenCalledTimes(1);
  expect(alerts()).toEqual([]);
  await act(async () => { sending.reject(offline()); });
  expect(alerts()).toEqual([offlineText]);
  await waitFor(() => expect(box(labels.milk)).not.toBeDisabled());
  expect(requestIds(removeShoppingItem)).toEqual(['request-2']);
  // Sent again as it was, it is the same request.
  jest.mocked(removeShoppingItem).mockRejectedValueOnce(offline());
  await fireEvent.press(chip('목록에서 지우기: 우유'));
  await waitFor(() => expect(removeShoppingItem).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(box(labels.milk)).not.toBeDisabled());
  expect(requestIds(removeShoppingItem)).toEqual(['request-2', 'request-2']);
  // Another line is another request.
  jest.mocked(removeShoppingItem).mockRejectedValueOnce(offline());
  await fireEvent.press(chip('목록에서 지우기: 달걀'));
  await waitFor(() => expect(removeShoppingItem).toHaveBeenCalledTimes(3));
  await waitFor(() => expect(box(labels.milk)).not.toBeDisabled());
  expect(requestIds(removeShoppingItem)).toEqual(['request-2', 'request-2', 'request-3']);
  expect(alerts()).toEqual([offlineText]);
  expect(getShoppingList).toHaveBeenCalledTimes(1);
  // The reason follows the press: it is under the eggs now, no longer under the milk.
  expect(controls('살 것')).toEqual(under(['brush', 'filter', 'milk', 'eggs'], 'eggs', offlineText));

  // Once it goes through the error is gone, and the line with it.
  await fireEvent.press(chip('목록에서 지우기: 달걀'));
  await waitFor(() => expect(said()).toEqual(['목록에서 지웠어요: 달걀']));
  expect(alerts()).toEqual([]);
  expect(requestIds(removeShoppingItem)).toEqual(['request-2', 'request-2', 'request-3', 'request-3']);
  await waitFor(() => expect(getShoppingList).toHaveBeenCalledTimes(2));
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.milk]);
  // A part's round is part of what is sent: the next round of the same consumable is another request.
  jest.mocked(buyConsumableSupply).mockRejectedValueOnce(offline());
  await fireEvent.press(box(labels.filter));
  await waitFor(() => expect(alerts()).toEqual([offlineText]));
  await waitFor(() => expect(box(labels.filter)).not.toBeDisabled());
  expect(controls('살 것')).toEqual(under(['brush', 'filter', 'milk'], 'filter', offlineText));
  server.supplies = [{ ...filter, round: 3 }];
  jest.mocked(buyConsumableSupply).mockRejectedValueOnce({ code: 'PT409', message: 'ROUND_CHANGED' });
  await fireEvent.press(box(labels.filter));
  await waitFor(() => expect(alerts()).toEqual(['그사이 소모품을 교체했어요. 목록을 새로 확인해 주세요.']));
  // The consumable still asks, for its next round: the reason stays under its row.
  await waitFor(() => expect(controls('살 것')).toEqual(under(['filter', 'milk'], 'filter', '그사이 소모품을 교체했어요. 목록을 새로 확인해 주세요.')));
  await fireEvent.press(box(labels.filter));
  await waitFor(() => expect(said()).toEqual(['샀어요: 정수기 필터. 바꾼 뒤에는 소모품에서 교체 완료를 눌러 주세요.']));
  expect(jest.mocked(buyConsumableSupply).mock.calls).toEqual([
    [{ householdId: 'home', consumableId: 'c1', round: 2 }, 'request-4'], [{ householdId: 'home', consumableId: 'c1', round: 2 }, 'request-4'],
    [{ householdId: 'home', consumableId: 'c1', round: 3 }, 'request-5'],
  ]);
});

test('the shops open only on a press: the cheapest-first search for a part, or the link the family saved', async () => {
  await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.filter })).toBeTruthy();
  expect(Linking.openURL).not.toHaveBeenCalled();
  await fireEvent.press(chip('쿠팡에서 최저가 검색: 정수기 필터 F-123'));
  expect(Linking.openURL).toHaveBeenLastCalledWith(coupang('정수기 필터 F-123'));
  await fireEvent.press(chip('쿠팡에서 최저가 검색: 칫솔'));
  expect(Linking.openURL).toHaveBeenLastCalledWith(coupang('칫솔'));
  await fireEvent.press(chip('구매 링크 열기: 정수기 필터'));
  expect(Linking.openURL).toHaveBeenLastCalledWith('https://shop.example/filter');
  expect(Linking.openURL).toHaveBeenCalledTimes(3);
  expect(alerts()).toEqual([]);
  // The chips show a short word under their full name.
  expect(within(chip('쿠팡에서 최저가 검색: 칫솔')).getByText('쿠팡 최저가')).toBeTruthy();
  expect(within(chip('구매 링크 열기: 정수기 필터')).getByText('구매 링크')).toBeTruthy();
  expect(within(chip('소모품 보기: 칫솔')).getByText('소모품')).toBeTruthy();
  expect(within(chip('목록에서 지우기: 우유')).getByText('지우기')).toBeTruthy();

  // A shop that cannot be opened is said, each in its own words, and the next thing done takes the remark away.
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('no browser'));
  await fireEvent.press(chip('쿠팡에서 최저가 검색: 칫솔'));
  await waitFor(() => expect(alerts()).toEqual(['쿠팡을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.']));
  expect(controls('살 것')).toEqual(under(['brush', 'filter', 'milk', 'eggs'], 'brush', '쿠팡을 열지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('no browser'));
  await fireEvent.press(chip('구매 링크 열기: 정수기 필터'));
  await waitFor(() => expect(alerts()).toEqual(['구매 링크를 열지 못했어요. 소모품에서 주소를 확인해 주세요.']));
  expect(controls('살 것')).toEqual(under(['brush', 'filter', 'milk', 'eggs'], 'filter', '구매 링크를 열지 못했어요. 소모품에서 주소를 확인해 주세요.'));
  await fireEvent.press(chip('쿠팡에서 최저가 검색: 칫솔'));
  await waitFor(() => expect(alerts()).toEqual([]));
  // Opening a shop sends no command and reads nothing; it also takes a note about the last command away.
  expect(getShoppingList).toHaveBeenCalledTimes(1);
  expect(buyConsumableSupply).not.toHaveBeenCalled();
  await fireEvent.press(box(labels.milk));
  await waitFor(() => expect(said()).toEqual(['샀어요: 우유']));
  await fireEvent.press(chip('쿠팡에서 최저가 검색: 칫솔'));
  await waitFor(() => expect(said()).toEqual([]));
});

test('a saved link that is not https is not offered from the list; its consumable still is', async () => {
  server = list({ supplies: [{ ...filter, purchase_url: 'http://shop.example/filter' }, { ...brush, purchase_url: '  https://shop.example/brush ' }] });
  await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.filter })).toBeTruthy();
  expect(controls('살 것')).toEqual([...rows.filter.slice(0, 3), ...rows.brush, '구매 링크 열기: 칫솔']);
  await fireEvent.press(chip('구매 링크 열기: 칫솔'));
  expect(Linking.openURL).toHaveBeenLastCalledWith('https://shop.example/brush');
});

test('a list that cannot be read says why and can be asked for again; shown again it is read again and keeps what is on screen meanwhile', async () => {
  jest.mocked(getShoppingList).mockRejectedValueOnce({ code: 'PGRST202', message: 'Could not find the function' });
  const shown = await show(view());
  await waitFor(() => expect(alerts()).toEqual(['서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.']));
  expect(screen.queryByLabelText('살 것 적기')).toBeNull();
  expect(header('살 것')).toBeNull();
  expect(screen.queryByText('장보기 목록을 불러오고 있어요.')).toBeNull();
  jest.mocked(getShoppingList).mockRejectedValueOnce(offline());
  await fireEvent.press(screen.getByRole('button', { name: '장보기 목록 다시 불러오기' }));
  await waitFor(() => expect(alerts()).toEqual([offlineText]));
  await fireEvent.press(screen.getByRole('button', { name: '장보기 목록 다시 불러오기' }));
  expect(await screen.findByRole('checkbox', { name: labels.milk })).toBeTruthy();
  expect(alerts()).toEqual([]);
  expect(screen.queryByRole('button', { name: '장보기 목록 다시 불러오기' })).toBeNull();
  expect(getShoppingList).toHaveBeenCalledTimes(3);

  // Shown again: read again. Until the answer comes the last list stays, with what was typed.
  await fireEvent.press(box(labels.milk));
  await waitFor(() => expect(said()).toEqual(['샀어요: 우유']));
  await waitFor(() => expect(getShoppingList).toHaveBeenCalledTimes(4));
  await fireEvent.changeText(field(), '휴지');
  // Typing takes away only what was said about the last line written: what a row's command did is still said.
  expect(said()).toEqual(['샀어요: 우유']);
  holdReads();
  server.items = [juice];
  await shown.rerender(wrap(view({ refreshSignal: 1 })));
  expect(getShoppingList).toHaveBeenCalledTimes(5);
  expect(screen.queryByText('장보기 목록을 불러오고 있어요.')).toBeNull();
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.eggs]);
  expect(field().props.value).toBe('휴지');
  // What a command answered belongs to the visit it was given in.
  expect(said()).toEqual([]);
  await releaseReads();
  expect(controls('살 것')).toEqual([...rows.brush, ...rows.filter, ...rows.juice]);
  expect(field().props.value).toBe('휴지');

  // A read that fails later takes the list away and says why; what a command said in this visit stays above it.
  jest.mocked(buyShoppingItem).mockRejectedValueOnce({ code: 'PT409', message: 'ALREADY_BOUGHT' });
  jest.mocked(getShoppingList).mockRejectedValueOnce(offline());
  await fireEvent.press(box(labels.juice));
  await waitFor(() => expect(alerts()).toEqual(['다른 가족이 먼저 샀다고 표시했어요. 목록을 새로 확인해 주세요.', offlineText]));
  expect(screen.queryAllByRole('checkbox')).toEqual([]);
  expect(screen.queryByLabelText('살 것 적기')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '장보기 목록 다시 불러오기' }));
  expect(await screen.findByRole('checkbox', { name: labels.juice })).toBeTruthy();
  // What was typed is still there.
  expect(field().props.value).toBe('휴지');
});

test('another household is another list: it is asked for by its own id and the first one is not shown for it', async () => {
  const shown = await show(view());
  expect(await screen.findByRole('checkbox', { name: labels.milk })).toBeTruthy();
  holdReads();
  server = list({ items: [eggs] });
  await shown.rerender(wrap(view({ householdId: 'other-home' })));
  expect(getShoppingList).toHaveBeenLastCalledWith('other-home');
  expect(screen.getByText('장보기 목록을 불러오고 있어요.')).toBeTruthy();
  expect(screen.queryAllByRole('checkbox')).toEqual([]);
  await releaseReads();
  expect(controls('살 것')).toEqual(rows.eggs);
  await fireEvent.press(box(labels.eggs));
  await waitFor(() => expect(said()).toEqual(['샀어요: 달걀']));
  expect(buyShoppingItem).toHaveBeenCalledWith({ householdId: 'other-home', itemId: 's2' }, 'request-1');
});

test('S24-J-A several things bought can be put in the fridge in one go; for one, or for what does not go there, its row is enough', async () => {
  const onPutAway = jest.fn();
  const bought = (id: string, title: string, rest: Partial<BoughtItem> = {}): BoughtItem => ({ ...rice(), id, title, stored: false, ...rest });
  const all = () => screen.queryByRole('button', { name: /한꺼번에 냉장고에 넣기$/ })?.props.accessibilityLabel ?? null;
  server = list({ bought: [bought('b1', '시금치'), bought('b2', '처음 보는 것'), bought('b3', '휴지'), bought('b4', '두부', { stored: true }), bulb()] });
  await show(view({ onPutAway }));
  // What the app does not know may go in; paper towels do not, and what is in already is not counted.
  await waitFor(() => expect(all()).toBe('산 것 2개 한꺼번에 냉장고에 넣기'));
  expect(screen.getByText('🧊 2개 한꺼번에 냉장고에 넣기')).toBeTruthy();
  await fireEvent.press(chip('산 것 2개 한꺼번에 냉장고에 넣기'));
  expect(onPutAway).toHaveBeenCalledTimes(1);
  // While a command is on its way it waits with the others.
  const letThrough = pause(returnShoppingItem);
  await fireEvent.press(screen.getByRole('checkbox', { name: /^두부 샀어요/, checked: true }));
  expect(chip('산 것 2개 한꺼번에 냉장고에 넣기')).toBeDisabled();
  await letThrough();
  await waitFor(() => expect(chip('산 것 2개 한꺼번에 냉장고에 넣기')).toBeEnabled());
  server = list({ bought: [bought('b1', '시금치'), bought('b3', '휴지')] });
  await screen.rerender(wrap(view({ onPutAway, refreshSignal: 1 })));
  await waitFor(() => expect(all()).toBeNull());
  expect(chip('냉장고에 넣기: 시금치')).toBeTruthy();
});

test('S24-J-A one vegetable put in from its row has its place and its recommended date, counted from the day it was bought', async () => {
  const today = householdToday();
  server = list({ bought: [{ ...rice(), id: 'b1', title: '감자', bought_at: `${addDays(today, -2)}T03:00:00Z`, stored: false }] });
  jest.mocked(addFridgeItem).mockResolvedValue(null);
  await show(view());
  await fireEvent.press(await screen.findByRole('button', { name: '냉장고에 넣기: 감자' }));
  const form = () => within(screen.getByLabelText('감자 냉장고에 넣기'));
  expect(form().getByRole('radio', { name: '🥫 실온' }).props.accessibilityState).toMatchObject({ checked: true });
  const best = (days: number) => form().queryByText(new RegExp(`^권장 날짜는 ${formatDay(addDays(today, days), today).replace(/[()]/g, '\\$&')}까지예요`));
  expect(best(12)).toBeTruthy();
  await fireEvent.press(form().getByRole('radio', { name: '🧊 냉장' }));
  expect(best(8)).toBeTruthy();
  // S24-K-B: the day it was marked as bought is the answer already, and another can be given and taken back.
  const answered = (name: string) => form().getByRole('radio', { name }).props.accessibilityState.checked;
  expect(answered('2~3일 전')).toBe(true);
  await fireEvent.press(form().getByRole('radio', { name: '어제' }));
  expect([answered('어제'), !!best(9)]).toEqual([true, true]);
  await fireEvent.press(form().getByRole('radio', { name: '2~3일 전' }));
  expect(best(8)).toBeTruthy();
  await fireEvent.press(chip('냉장고에 넣기'));
  await waitFor(() => expect(said()).toEqual(['냉장고에 넣었어요: 감자']));
  expect(jest.mocked(addFridgeItem).mock.calls).toEqual([[{ householdId: 'home', shoppingItemId: 'b1', title: '감자', place: 'FRIDGE', useBy: addDays(today, 8), suggested: true, boughtOn: addDays(today, -2) }, 'request-1']]);

  // A server that could not keep it: said.
  server = list({ bought: [{ ...rice(), id: 'b2', title: '감자', stored: false }] });
  await screen.rerender(wrap(view({ refreshSignal: 1 })));
  jest.mocked(addFridgeItem).mockResolvedValueOnce({ id: 'f1', title: '감자', place: 'PANTRY', use_by: null, days_left: null, version: 1, suggested: false, days_kept: null, bought_on: null });
  await fireEvent.press(await screen.findByRole('button', { name: '냉장고에 넣기: 감자' }));
  await fireEvent.press(chip('냉장고에 넣기'));
  await waitFor(() => expect(said()).toEqual(['냉장고에 넣었어요: 감자. 권장 날짜는 서버를 업데이트한 뒤부터 저장돼요.']));
});

test('S24-J-B a receipt can be read whatever is on the list, also when nothing was bought', async () => {
  const onReadReceipt = jest.fn();
  jest.mocked(getShoppingList).mockResolvedValue({ supplies: [], items: [], bought: [] });
  await show(view({ onReadReceipt }));
  await fireEvent.press(await screen.findByRole('button', { name: '영수증으로 산 것 표시하기' }));
  expect(onReadReceipt).toHaveBeenCalledTimes(1);
});

test('S24-N a line says that the food was thrown away again and again lately; a list whose waste cannot be read is as before', async () => {
  const today = householdToday();
  jest.mocked(getWaste).mockResolvedValue([['w1', '우유 1L', 0], ['w2', '달걀', -3], ['w3', '우유', -20]].map(([id, title, days]) => (
    { id: String(id), title: String(title), thrown_on: addDays(today, Number(days)) })));
  server = list({ items: [milk, eggs, { id: 's6', title: '우유', created_by: null }] });
  await show(view());
  expect(await screen.findByRole('checkbox', { name: `${labels.milk} · 최근 30일에 2번 버렸어요` })).toBeTruthy();
  // Once is not often, and a line of someone who has left has only this to say.
  expect(box(labels.eggs)).toBeTruthy();
  expect(box('우유 샀어요, 최근 30일에 2번 버렸어요')).toBeTruthy();
  expect(jest.mocked(getWaste).mock.calls).toEqual([[{ householdId: 'home', from: addDays(today, -29), to: today }]]);
  // It is read again with the list when the screen is shown again.
  jest.mocked(getWaste).mockRejectedValue({ code: 'PGRST202', message: 'x' });
  await screen.rerender(wrap(view({ refreshSignal: 1 })));
  await waitFor(() => expect(box(labels.milk)).toBeTruthy());
  expect(alerts()).toEqual([]);
});

test('S24-S several things written in one go are asked about, and written in one step or as one', async () => {
  jest.mocked(addShoppingItems).mockImplementation(async ({ titles }) => titles.map((title) => {
    const waiting = server.items.find((line) => line.title === title);
    if (waiting) return { id: waiting.id, title, outcome: 'LISTED' };
    server.items.push({ id: `s${++lines}`, title, created_by: 'me-account' });
    return { id: `s${lines}`, title, outcome: 'ADDED' };
  }));
  server = list({ items: [milk] });
  await show(view());
  const question = () => screen.queryByLabelText('여러 가지 나눠 적기');
  const written = () => (controls('살 것') ?? []).filter((name) => name.startsWith('[')).map((name) => name.slice(4).split(' 샀어요')[0]);
  await fireEvent.changeText(field(), '우유 건전지 치즈 간장');
  // Things to buy have no place yet.
  expect(within(within(question()!).getByLabelText('나눠 적을 것')).getAllByLabelText(/./).map((node) => node.props.accessibilityLabel)).toEqual(['우유', '건전지', '치즈', '간장']);

  // The add button and the done key do not write them as one unseen.
  await fireEvent.press(addButton());
  expect(fieldError()).toBe('아래에서 나눠 적을지 골라 주세요.');
  await fireEvent(field(), 'submitEditing');
  expect(addShoppingItem).not.toHaveBeenCalled();
  expect(addShoppingItems).not.toHaveBeenCalled();

  jest.mocked(addShoppingItems).mockRejectedValueOnce(offline());
  await fireEvent.press(chip('4개로 나눠 적기'));
  await waitFor(() => expect(fieldError()).toBe(offlineText));
  expect(field().props.value).toBe('우유 건전지 치즈 간장');
  await fireEvent.press(chip('4개로 나눠 적기'));
  await waitFor(() => expect(written()).toEqual(['우유', '건전지', '치즈', '간장']));
  const sent = [{ householdId: 'home', titles: ['우유', '건전지', '치즈', '간장'] }, 'request-1'];
  expect(mocked(addShoppingItems).mock.calls).toEqual([sent, sent]);
  // Said under the line it was written in. What waited already is not written twice.
  expect(underField()).toEqual(['살 것에 3개를 적었어요: 건전지, 치즈 외 1개. 이미 있던 1개는 그대로예요.']);
  expect(field().props.value).toBe('');
  expect(question()).toBeNull();

  await fireEvent.changeText(field(), '딸기 우유');
  await fireEvent.press(chip('하나로 적기'));
  await waitFor(() => expect(written()).toContain('딸기 우유'));
  expect(mocked(addShoppingItem).mock.calls).toEqual([[{ householdId: 'home', title: '딸기 우유' }, 'request-2']]);
  expect(underField()).toEqual(['살 것에 적었어요: 딸기 우유']);
  expect(question()).toBeNull();
});

test('S24-S what is typed while several are being written stays; one name may be as long as before', async () => {
  jest.mocked(addShoppingItems).mockImplementation(async ({ titles }) => titles.map((title, index) => ({ id: `n${index}`, title, outcome: 'ADDED' })));
  await show(view());
  const release = pause(addShoppingItems);
  await fireEvent.changeText(field(), '치즈 간장');
  await fireEvent.press(chip('2개로 나눠 적기'));
  await fireEvent.changeText(field(), '치즈 간장 두');
  await release();
  await waitFor(() => expect(underField()).toEqual(['살 것에 2개를 적었어요: 치즈, 간장']));
  expect(field().props.value).toBe('치즈 간장 두');
  await fireEvent.changeText(field(), '가'.repeat(61));
  await fireEvent.press(addButton());
  expect(fieldError()).toBe('살 것은 60자까지 적을 수 있어요.');
  expect(addShoppingItem).not.toHaveBeenCalled();
});

describe('S24-T a line kept as one that holds several names', () => {
  const joined: ShoppingItem = { id: 'joined', title: '우유 건전지 치즈 간장', created_by: 'mom-account' };
  const open = '4개로 나누기: 우유 건전지 치즈 간장';
  const question = () => screen.queryByLabelText('우유 건전지 치즈 간장 나누기');
  const waiting = () => (controls('살 것') ?? []).filter((name) => name.startsWith('[')).map((name) => name.slice(4).split(' 샀어요')[0]);
  /** As the server and the two commands do it; `first`: what someone else did to the line meanwhile. */
  const parts = (first?: () => void) => async ({ itemId, titles }: { itemId: string; titles: string[] }) => {
    first?.();
    const items = titles.map((title) => {
      const there = server.items.find((line) => line.title === title);
      if (there) return { id: there.id, title, outcome: 'LISTED' as const };
      server.items.push({ id: `s${++lines}`, title, created_by: 'me-account' });
      return { id: `s${lines}`, title, outcome: 'ADDED' as const };
    });
    const parted = server.items.some((line) => line.id === itemId);
    server.items = server.items.filter((line) => line.id !== itemId);
    return { parted, items };
  };
  beforeEach(() => {
    jest.mocked(splitShoppingItem).mockImplementation(parts());
    server = list({ items: [joined, milk, { id: 'kimchi', title: '배추 김치', created_by: 'me-account' }] });
  });

  test('is asked about under the line, and becomes a line for each', async () => {
    await show(view());
    // Only this line has the button: neither one name nor a pair that may be one thing.
    await waitFor(() => expect(controls('살 것')).toEqual([
      '[ ] 우유 건전지 치즈 간장 샀어요, 적은 사람: 엄마', '목록에서 지우기: 우유 건전지 치즈 간장', open,
      ...rows.milk, '[ ] 배추 김치 샀어요, 적은 사람: 나', '목록에서 지우기: 배추 김치',
    ]));
    expect(within(chip(open)).getByText('4개로 나누기')).toBeTruthy();

    // Nothing is parted before the answer.
    await fireEvent.press(chip(open));
    expect(within(within(question()!).getByLabelText('나눠 적을 것')).getAllByLabelText(/./).map((node) => node.props.accessibilityLabel)).toEqual(['우유', '건전지', '치즈', '간장']);
    expect(screen.queryByRole('button', { name: open })).toBeNull();
    await fireEvent.press(chip('우유 건전지 치즈 간장 나누기 취소'));
    expect(question()).toBeNull();
    expect(splitShoppingItem).not.toHaveBeenCalled();

    // A failure is said under the line, which stays as it was; pressed again it is the same request.
    await fireEvent.press(chip(open));
    jest.mocked(splitShoppingItem).mockRejectedValueOnce(offline());
    await fireEvent.press(chip('4개로 나누기'));
    // The first button of the question is called by its own words.
    await waitFor(() => expect(controls('살 것')!.slice(0, 5)).toEqual([
      '[ ] 우유 건전지 치즈 간장 샀어요, 적은 사람: 엄마', '목록에서 지우기: 우유 건전지 치즈 간장', undefined, '우유 건전지 치즈 간장 나누기 취소', `! ${offlineText}`]));

    holdReads();
    await fireEvent.press(chip('4개로 나누기'));
    // Shown at once, before the list is read again. What waited already is not there twice.
    await waitFor(() => expect(waiting()).toEqual(['우유', '배추 김치', '건전지', '치즈', '간장']));
    expect(box('건전지 샀어요, 적은 사람: 나')).toBeTruthy();
    const sent = [{ householdId: 'home', itemId: 'joined', titles: ['우유', '건전지', '치즈', '간장'] }, 'request-1'];
    expect(mocked(splitShoppingItem).mock.calls).toEqual([sent, sent]);
    expect(said()).toEqual(['4개로 나눴어요: 우유, 건전지 외 2개. 이미 있던 1개는 그대로예요.']);
    expect(alerts()).toEqual([]);
    expect(question()).toBeNull();
    await releaseReads();
    expect(getShoppingList).toHaveBeenCalledTimes(2);
    expect(waiting()).toEqual(['우유', '배추 김치', '건전지', '치즈', '간장']);
  });

  test('says so when someone else bought it first, and everything waits while it is parted', async () => {
    jest.mocked(splitShoppingItem).mockImplementation(parts(() => {
      server.items = server.items.filter((line) => line.id !== 'joined');
      server.bought.unshift({ id: 'joined', title: joined.title, consumable_id: null, bought_by: 'dad-account', bought_at: hoursAgo(0) });
    }));
    server.items.push({ id: 'pair', title: '두부, 콩나물', created_by: 'me-account' });
    await show(view());
    await fireEvent.press(await screen.findByRole('button', { name: open }));
    // Asked under the line that was pressed, not under the other.
    expect(question()).toBeTruthy();
    expect(screen.queryByLabelText('두부, 콩나물 나누기')).toBeNull();
    const release = pause(splitShoppingItem);
    await fireEvent.press(chip('4개로 나누기'));
    for (const control of [...senders(), chip('4개로 나누기'), chip('우유 건전지 치즈 간장 나누기 취소'), chip('2개로 나누기: 두부, 콩나물')]) expect(control).toBeDisabled();
    await release();
    await waitFor(() => expect(controls('산 것')).toEqual(['[x] 우유 건전지 치즈 간장 샀어요, 산 사람: 아빠 · 오늘']));
    expect(waiting()).toEqual(['우유', '배추 김치', '두부, 콩나물', '건전지', '치즈', '간장']);
    expect(said()).toEqual(['원래 줄은 그사이 다른 가족이 샀거나 지웠으니 목록을 확인해 주세요: 우유 건전지 치즈 간장. 살 것에 3개를 적었어요: 건전지, 치즈 외 1개. 이미 있던 1개는 그대로예요.']);
  });

  test('is not asked by itself when the line comes back, and the button takes back what was said', async () => {
    await show(view());
    await fireEvent.press(await screen.findByRole('button', { name: open }));
    await fireEvent.press(box('우유 건전지 치즈 간장 샀어요, 적은 사람: 엄마'));
    await waitFor(() => expect(controls('산 것')).toEqual([`[x] ${labels.mine(joined.title)}`]));
    // What was bought is parted in the fridge.
    expect(screen.queryByRole('button', { name: open })).toBeNull();
    await fireEvent.press(box(labels.mine(joined.title), true));
    await waitFor(() => expect(waiting()).toContain(joined.title));
    expect(question()).toBeNull();
    expect(said()).toEqual([`다시 살 것으로 옮겼어요: ${joined.title}`]);
    await fireEvent.press(chip(open));
    expect(question()).toBeTruthy();
    expect(said()).toEqual([]);
  });
});
