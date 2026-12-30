import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ShoppingListView } from '../ShoppingListView';
import { createShoppingRequestId, getShoppingList, type ShoppingList } from '../shopping';
import { addShoppingItems, addStaple, getStaples, removeStaple, type Staple } from '../staples';

// The real list screen around the card; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
jest.mock('@/features/household/MemberNames', () => ({ ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: () => new Map([['dad-account', '아빠']]) }));
jest.mock('../shopping', () => ({ ...jest.requireActual('../shopping'), getShoppingList: jest.fn(), createShoppingRequestId: jest.fn() }));
jest.mock('../staples', () => ({
  ...jest.requireActual('../staples'), getStaples: jest.fn(), addStaple: jest.fn(), removeStaple: jest.fn(), addShoppingItems: jest.fn(),
}));

/** What the server keeps: the list and the names, changed by the commands as the server changes them. */
let server: ShoppingList;
let names: Staple[];
const staple = (title: string): Staple => ({ id: `t-${title}`, title });
const copy = <T,>(value: T) => JSON.parse(JSON.stringify(value)) as T;
beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let requests = 0;
  jest.mocked(createShoppingRequestId).mockImplementation(() => `request-${++requests}`);
  server = { supplies: [], items: [{ id: 's1', title: '휴지', created_by: 'dad-account' }], bought: [] };
  names = ['우유', '휴지', '달걀', '식빵'].map(staple);
  jest.mocked(getShoppingList).mockImplementation(async () => copy(server));
  jest.mocked(getStaples).mockImplementation(async () => copy(names));
  jest.mocked(addStaple).mockImplementation(async ({ title }) => {
    names = [...names, staple(title)];
    return staple(title);
  });
  jest.mocked(removeStaple).mockImplementation(async ({ stapleId }) => { names = names.filter(({ id }) => id !== stapleId); });
  jest.mocked(addShoppingItems).mockImplementation(async ({ titles }) => titles.map((title) => {
    const there = server.items.find((item) => item.title === title);
    if (there) return { id: there.id, title, outcome: 'LISTED' as const };
    const item = { id: `s-${title}`, title, created_by: 'me-account' };
    server.items.push(item);
    return { id: item.id, title, outcome: 'ADDED' as const };
  }));
});
afterEach(() => { jest.restoreAllMocks(); });

const view = (extra: { refreshSignal?: number; householdId?: string } = {}) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>
  <ShoppingListView householdId={extra.householdId ?? 'home'} refreshSignal={extra.refreshSignal} onOpenConsumable={jest.fn()} onPutAway={jest.fn()} onReadReceipt={jest.fn()} />
</SafeAreaProvider>;
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.press(button(name));
const opener = '자주 사는 것에서 고르기';
const open = async () => { await fireEvent.press(await screen.findByRole('button', { name: opener })); };
/** The names to choose, a chosen one with its mark. */
const choices = () => {
  const group = screen.queryByLabelText('살 것에 넣을 것을 골라 주세요');
  return group && within(group).getAllByRole('checkbox').map((node) => `${node.props.accessibilityState.checked ? '✓ ' : ''}${node.props.accessibilityLabel}`);
};
const choose = (title: string) => fireEvent.press(within(screen.getByLabelText('살 것에 넣을 것을 골라 주세요')).getByRole('checkbox', { name: title }));
const waiting = () => within(screen.getByLabelText('살 것')).getAllByRole('checkbox').map((node) => node.props.accessibilityLabel);
const chips = (group: string) => {
  const found = screen.queryByLabelText(group);
  return found && within(found).getAllByRole('button').map((node) => node.props.accessibilityLabel);
};
const said = () => screen.queryAllByRole('status').map((node) => node.props.children);
const alerts = () => screen.queryAllByRole('alert').map((node) => node.props.children);
const refused = (message: string, code = 'PT409') => ({ code, message });

test('closed it is one button; open, the names that do not wait yet are chosen and written on the list together', async () => {
  await render(view());
  await open();
  expect(screen.getByRole('header', { name: '자주 사는 것' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: opener })).toBeNull();
  expect(choices()).toEqual(['우유', '달걀', '식빵']);
  expect(screen.getByText('이미 살 것에 있어요: 휴지')).toBeTruthy();
  expect(button('넣을 것을 골라 주세요')).toBeDisabled();
  await choose('식빵');
  await choose('우유');
  expect(choices()).toEqual(['✓ 우유', '달걀', '✓ 식빵']);
  await press('2개 살 것에 넣기');
  // In the order they are shown, not the one they were pressed in.
  await waitFor(() => expect(waiting()).toEqual(['휴지 샀어요, 적은 사람: 아빠', '우유 샀어요, 적은 사람: 나', '식빵 샀어요, 적은 사람: 나']));
  expect(jest.mocked(addShoppingItems).mock.calls).toEqual([[{ householdId: 'home', titles: ['우유', '식빵'] }, 'request-1']]);
  expect(said()).toEqual(['살 것에 2개를 적었어요: 우유, 식빵']);
  await waitFor(() => expect(getShoppingList).toHaveBeenCalledTimes(2));
  // Closed again, and the next time nothing is chosen.
  await open();
  expect(choices()).toEqual(['달걀']);
  expect(screen.getByText('이미 살 것에 있어요: 우유, 휴지, 식빵')).toBeTruthy();
  // One name needs no button for all of them.
  expect(screen.queryByRole('button', { name: '모두 고르기' })).toBeNull();
});

test('what was written shows at once, before the list is read again; one that waited already is not written twice', async () => {
  await render(view());
  await open();
  await press('모두 고르기');
  expect(choices()).toEqual(['✓ 우유', '✓ 달걀', '✓ 식빵']);
  // Someone else writes one of them meanwhile, and the next read is held back.
  server.items.push({ id: 's7', title: '달걀', created_by: 'dad-account' });
  let letGo!: () => void;
  const held = new Promise<void>((resolve) => { letGo = resolve; });
  jest.mocked(getShoppingList).mockImplementation(async () => { const now = copy(server); await held; return now; });
  await press('3개 살 것에 넣기');
  await waitFor(() => expect(said()).toEqual(['살 것에 2개를 적었어요: 우유, 식빵. 이미 있던 1개는 그대로예요.']));
  expect(waiting()).toEqual(['휴지 샀어요, 적은 사람: 아빠', '우유 샀어요, 적은 사람: 나', '식빵 샀어요, 적은 사람: 나']);
  await act(async () => { letGo(); });
  expect(waiting()).toEqual(['휴지 샀어요, 적은 사람: 아빠', '달걀 샀어요, 적은 사람: 아빠', '우유 샀어요, 적은 사람: 나', '식빵 샀어요, 적은 사람: 나']);
  await open();
  expect(choices()).toBeNull();
  expect(screen.getByText('저장한 것이 모두 이미 살 것에 있어요.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /살 것에 넣기|넣을 것을 골라/ })).toBeNull();
});

test('all are chosen and left out with one press; closing forgets what was chosen, and one written down meanwhile is not chosen any more', async () => {
  const shown = await render(view());
  await open();
  await press('모두 고르기');
  await press('모두 빼기');
  expect(choices()).toEqual(['우유', '달걀', '식빵']);
  await choose('우유');
  await choose('달걀');
  expect(button('모두 고르기')).toBeTruthy();
  server.items.push({ id: 's7', title: '달걀', created_by: 'dad-account' });
  await shown.rerender(view({ refreshSignal: 1 }));
  await waitFor(() => expect(choices()).toEqual(['✓ 우유', '식빵']));
  expect(button('1개 살 것에 넣기')).not.toBeDisabled();
  await press('자주 사는 것 닫기');
  await open();
  expect(choices()).toEqual(['우유', '식빵']);
  expect(addShoppingItems).not.toHaveBeenCalled();
});

test('no room for all of them: it is said, what was chosen stays, and after a lost connection the same request goes again', async () => {
  await render(view());
  await open();
  await choose('우유');
  jest.mocked(addShoppingItems).mockRejectedValueOnce(refused('LIST_FULL'));
  await press('1개 살 것에 넣기');
  await waitFor(() => expect(alerts()).toEqual(['살 것은 100개까지 둘 수 있어요. 산 것을 표시하거나 지운 뒤에 다시 시도해 주세요.']));
  expect(choices()).toEqual(['✓ 우유', '달걀', '식빵']);
  await waitFor(() => expect(getShoppingList).toHaveBeenCalledTimes(2));
  jest.mocked(addShoppingItems).mockRejectedValueOnce(new TypeError('Network request failed'));
  await press('1개 살 것에 넣기');
  await waitFor(() => expect(alerts()).toEqual(['네트워크를 확인하고 다시 시도해 주세요.']));
  await press('1개 살 것에 넣기');
  await waitFor(() => expect(said()).toEqual(['살 것에 적었어요: 우유']));
  expect(alerts()).toEqual([]);
  expect(jest.mocked(addShoppingItems).mock.calls.map(([, request]) => request)).toEqual(['request-1', 'request-2', 'request-2']);
});

test('while the names are being written nothing of the card can be pressed', async () => {
  await render(view());
  await open();
  await choose('우유');
  let letGo!: () => void;
  const usual = jest.mocked(addShoppingItems).getMockImplementation()!;
  const held = new Promise<void>((resolve) => { letGo = resolve; });
  jest.mocked(addShoppingItems).mockImplementationOnce(async (...given) => { await held; return usual(...given); });
  await press('1개 살 것에 넣기');
  for (const name of ['1개 살 것에 넣기', '모두 고르기', '자주 사는 것 고치기']) expect(button(name)).toBeDisabled();
  await press('1개 살 것에 넣기');
  expect(addShoppingItems).toHaveBeenCalledTimes(1);
  await act(async () => { letGo(); });
  expect(button(opener)).not.toBeDisabled();
});

test('with none kept yet, a name is typed or taken from what was on the list, and can then be chosen', async () => {
  names = [];
  server.bought = [{ id: 's3', title: '쌀', consumable_id: null, bought_by: null, bought_at: new Date().toISOString() },
    { id: 's4', title: '정수기 필터', consumable_id: 'c1', bought_by: null, bought_at: new Date().toISOString() }];
  await render(view());
  await open();
  expect(screen.getByText('우유나 휴지처럼 자주 사는 것을 저장해 두세요. 다음부터 골라서 한 번에 살 것에 넣을 수 있어요.')).toBeTruthy();
  expect(chips('장보기에 있던 것 저장하기')).toEqual(['자주 사는 것에 저장: 휴지', '자주 사는 것에 저장: 쌀']);
  expect(chips('저장한 것 지우기')).toBeNull();
  // What was said about a name is gone when it is opened again.
  await fireEvent.changeText(screen.getByLabelText('자주 사는 것 적기'), '우유\t두 팩');
  await press('자주 사는 것에 저장');
  expect(alerts()).toEqual(['이름은 한 줄로 적어 주세요.']);
  await press('닫기');
  await open();
  expect(alerts()).toEqual([]);
  await press('자주 사는 것에 저장: 쌀');
  await waitFor(() => expect(chips('저장한 것 지우기')).toEqual(['자주 사는 것에서 지우기: 쌀']));
  expect(said()).toEqual(['자주 사는 것에 저장했어요: 쌀']);
  // Still where names are kept: more are likely to follow.
  expect(chips('장보기에 있던 것 저장하기')).toEqual(['자주 사는 것에 저장: 휴지']);
  await fireEvent.changeText(screen.getByLabelText('자주 사는 것 적기'), ' 우유  ');
  await press('자주 사는 것에 저장');
  await waitFor(() => expect(chips('저장한 것 지우기')).toEqual(['자주 사는 것에서 지우기: 쌀', '자주 사는 것에서 지우기: 우유']));
  expect(screen.getByText('저장한 것 2개')).toBeTruthy();
  expect(screen.getByLabelText('자주 사는 것 적기').props.value).toBe('');
  expect(said()).toEqual(['자주 사는 것에 저장했어요: 우유']);
  expect(jest.mocked(addStaple).mock.calls).toEqual([[{ householdId: 'home', title: '쌀' }, 'request-1'], [{ householdId: 'home', title: '우유' }, 'request-2']]);
  await press('다 고쳤어요');
  expect(said()).toEqual([]);
  expect(choices()).toEqual(['쌀', '우유']);
  await press('자주 사는 것 고치기');
  expect(said()).toEqual([]);
});

test('the kept names are changed: one is taken off, a name that cannot be kept is said under the field', async () => {
  await render(view());
  await open();
  await press('자주 사는 것 고치기');
  expect(screen.getByRole('header', { name: '자주 사는 것 고치기' })).toBeTruthy();
  // What waits on the list is kept already, so there is nothing to offer.
  expect(chips('장보기에 있던 것 저장하기')).toBeNull();
  await press('자주 사는 것에서 지우기: 휴지');
  await waitFor(() => expect(chips('저장한 것 지우기')).toEqual(['우유', '달걀', '식빵'].map((title) => `자주 사는 것에서 지우기: ${title}`)));
  expect(said()).toEqual(['자주 사는 것에서 지웠어요: 휴지']);
  expect(removeStaple).toHaveBeenCalledWith({ householdId: 'home', stapleId: 't-휴지' }, 'request-1');
  // The line that waits stays, and its name can be kept again.
  expect(waiting()).toEqual(['휴지 샀어요, 적은 사람: 아빠']);
  expect(chips('장보기에 있던 것 저장하기')).toEqual(['자주 사는 것에 저장: 휴지']);

  const field = () => screen.getByLabelText('자주 사는 것 적기');
  await fireEvent.changeText(field(), '우유\t두 팩');
  await press('자주 사는 것에 저장');
  expect(alerts()).toEqual(['이름은 한 줄로 적어 주세요.']);
  expect(addStaple).not.toHaveBeenCalled();
  await fireEvent.changeText(field(), '우유');
  expect(alerts()).toEqual([]);
  jest.mocked(addStaple).mockRejectedValueOnce(refused('ALREADY_SAVED'));
  await press('자주 사는 것에 저장');
  await waitFor(() => expect(alerts()).toEqual(['이미 자주 사는 것에 있어요.']));
  expect(field().props.value).toBe('우유');
  // A failure of a pressed name is said by the names, not under the field.
  jest.mocked(removeStaple).mockRejectedValueOnce(refused('NOT_FOUND', 'PT404'));
  await press('자주 사는 것에서 지우기: 달걀');
  await waitFor(() => expect(alerts()).toEqual(['목록에 없는 항목이에요. 이미 지워졌어요.']));
  expect(field().props.accessibilityHint).toBeUndefined();
});

test('taking the last name off leaves the way to keep one, and a name typed meanwhile stays', async () => {
  names = [staple('우유')];
  await render(view());
  await open();
  await press('자주 사는 것 고치기');
  await fireEvent.changeText(screen.getByLabelText('자주 사는 것 적기'), '두부');
  await press('자주 사는 것에서 지우기: 우유');
  await waitFor(() => expect(chips('저장한 것 지우기')).toBeNull());
  expect(screen.getByLabelText('자주 사는 것 적기').props.value).toBe('두부');
  // A name taken from the list does not empty the field either.
  await press('자주 사는 것에 저장: 휴지');
  await waitFor(() => expect(chips('저장한 것 지우기')).toEqual(['자주 사는 것에서 지우기: 휴지']));
  expect(screen.getByLabelText('자주 사는 것 적기').props.value).toBe('두부');
});

test('names that cannot be read are said to be, and are read again; a server that does not keep them shows nothing', async () => {
  jest.mocked(getStaples).mockRejectedValueOnce(new TypeError('Network request failed'));
  await render(view());
  await open();
  await waitFor(() => expect(alerts()).toEqual(['네트워크를 확인하고 다시 시도해 주세요.']));
  await press('자주 사는 것 다시 불러오기');
  await waitFor(() => expect(choices()).toEqual(['우유', '달걀', '식빵']));
  await screen.unmount();
  jest.mocked(getStaples).mockResolvedValue(null);
  await render(view());
  await screen.findByLabelText('살 것');
  await waitFor(() => expect(screen.queryByRole('button', { name: opener })).toBeNull());
  expect(screen.queryByText(/자주 사는/)).toBeNull();
});
