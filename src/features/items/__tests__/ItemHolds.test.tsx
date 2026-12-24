import type { ComponentProps, ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { addDays, formatDay, householdToday } from '@/shared/dates';
import type { Location } from '@/features/locations/locations';
import { ItemDetail } from '../ItemDetail';
import { ItemHoldCard } from '../ItemHoldCard';
import { ItemList } from '../ItemList';
import { ItemsInUse } from '../ItemsInUse';
import { LocationItems } from '../LocationItems';
import { holdItem, listItemHolds, releaseItem, type ItemHold } from '../holds';
import { createItemRequestId, getItem, listItems, verifyItemLocation, type Item, type ItemSummary } from '../items';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
let mockMe: string | undefined = 'me-account';
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: mockMe ? { user: { id: mockMe } } : null, loading: false }) }));
const mockNames = new Map([['dad-account', '아빠'], ['son-account', '하준']]);
jest.mock('@/features/household/MemberNames', () => ({
  ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: () => mockNames,
}));
jest.mock('../holds', () => ({ ...jest.requireActual('../holds'), listItemHolds: jest.fn(), holdItem: jest.fn(), releaseItem: jest.fn() }));
jest.mock('../items', () => ({
  ...jest.requireActual('../items'), listItems: jest.fn(), getItem: jest.fn(), verifyItemLocation: jest.fn(), createItemRequestId: jest.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((onResolve) => { resolve = onResolve; });
  return { promise, resolve };
}
// Now is today in the household, a day ago is yesterday there.
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const thingNames: Record<string, string> = { i1: '가위', i2: '충전기', i3: '드라이버', i4: '우산', remote: '리모컨', battery: '건전지' };
const mark = (itemId: string, holderId: string, heldAt: string, name = thingNames[itemId] ?? ''): ItemHold =>
  ({ item_id: itemId, item_name: name, holder_id: holderId, held_at: heldAt });
const changed = () => ({ code: 'PT409', message: 'HOLDER_CHANGED' });
const offline = () => new TypeError('Network request failed');
const offlineText = '네트워크를 확인하고 다시 시도해 주세요.';
const changedText = '그사이 쓰는 사람이 바뀌었어요. 지금 상태를 확인한 뒤 다시 눌러 주세요.';
const nobodyText = '쓰는 사람이 없어요. 가져가서 쓰는 동안 표시해 두면 가족이 찾아다니지 않아도 돼요.';
const mocked = (command: unknown) => command as jest.Mock;
const requestIds = (command: unknown) => mocked(command).mock.calls.map(([, requestId]) => requestId);

/*
 * A stand-in for the server: the marks it would answer with (the latest first), changed by the two commands as the
 * server changes them, and a request sent again answered as before. A read answers with the marks as they were when
 * it began, also when the test holds the answer back.
 */
let server: ItemHold[];
let receipts: Map<string, unknown>;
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
/** The next call of a command reaches the stand-in, and its answer is lost on the way back. */
function loseAnswer(command: unknown) {
  const usual = mocked(command).getMockImplementation()!;
  mocked(command).mockImplementationOnce(async (...given: unknown[]) => { await usual(...given); throw offline(); });
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  mockMe = 'me-account';
  let requests = 0;
  jest.mocked(createItemRequestId).mockImplementation(() => `request-${++requests}`);
  server = [];
  receipts = new Map();
  holding = null;
  jest.mocked(listItemHolds).mockImplementation(async (_household, itemId = null) => {
    const answer = server.filter((hold) => itemId === null || hold.item_id === itemId).map((hold) => ({ ...hold }));
    if (holding) await holding;
    return answer;
  });
  jest.mocked(holdItem).mockImplementation(async ({ itemId, expectedHolderId }, requestId) => {
    const before = receipts.get(`hold:${requestId}`);
    if (before) return before as { heldAt: string };
    const current = server.find((hold) => hold.item_id === itemId) ?? null;
    if ((current?.holder_id ?? null) !== expectedHolderId) throw changed();
    const answer = { heldAt: new Date().toISOString() };
    server = [mark(itemId, 'me-account', answer.heldAt), ...server.filter((hold) => hold.item_id !== itemId)];
    receipts.set(`hold:${requestId}`, answer);
    return answer;
  });
  jest.mocked(releaseItem).mockImplementation(async ({ itemId, expectedHolderId }, requestId) => {
    if (receipts.has(`release:${requestId}`)) return;
    const current = server.find((hold) => hold.item_id === itemId && hold.holder_id === expectedHolderId);
    if (!current) throw changed();
    server = server.filter((hold) => hold !== current);
    receipts.set(`release:${requestId}`, true);
  });
});
afterEach(() => { jest.restoreAllMocks(); });

type CardProps = ComponentProps<typeof ItemHoldCard>;
const card = (extra: Partial<CardProps> = {}) => <ItemHoldCard householdId="home" itemId="i1" onGone={jest.fn()} {...extra} />;
const cardButtons = ['내가 쓰는 중이에요', '지금은 내가 써요', '제자리에 뒀어요', '제자리에 돌아왔어요'];
/** The buttons the card offers, in the order above. */
const offered = () => cardButtons.filter((name) => screen.queryByRole('button', { name }));
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const said = () => screen.queryAllByRole('status').map((node) => node.props.children);
const failed = () => screen.queryAllByRole('alert').map((node) => node.props.children);
const settle = () => act(async () => { await Promise.resolve(); });

test('the card is not there until the mark is read, when it cannot be read, or without a session', async () => {
  holdReads();
  const first = await render(card());
  expect(screen.toJSON()).toBeNull();
  expect(listItemHolds).toHaveBeenCalledTimes(1);
  expect(listItemHolds).toHaveBeenLastCalledWith('home', 'i1');
  await releaseReads();
  expect(screen.getByRole('header').props.children).toBe('지금 쓰는 사람');
  expect(screen.getByText(nobodyText)).toBeTruthy();
  await first.unmount();

  // Before the server has the feature, offline, or refused: no card and no failure text, as for a badge.
  for (const failure of [{ code: 'PGRST202', message: 'Could not find the function' }, offline(), { code: '42501', message: 'NOT_MEMBER' }]) {
    jest.mocked(listItemHolds).mockRejectedValueOnce(failure);
    const shown = await render(card({ itemId: 'i2' }));
    await waitFor(() => expect(listItemHolds).toHaveBeenLastCalledWith('home', 'i2'));
    await settle();
    expect(screen.toJSON()).toBeNull();
    await shown.unmount();
  }

  // Nobody is signed in: there is nobody to take the thing.
  mockMe = undefined;
  server = [mark('i1', 'son-account', hoursAgo(0))];
  await render(card());
  await waitFor(() => expect(listItemHolds).toHaveBeenCalledTimes(5));
  await settle();
  expect(screen.toJSON()).toBeNull();
});

test('nobody has it: one tap says I am using it, and the card says so before the mark is read again', async () => {
  await render(card());
  expect(await screen.findByText(nobodyText)).toBeTruthy();
  expect(offered()).toEqual(['내가 쓰는 중이에요']);
  expect([said(), failed()]).toEqual([[], []]);
  expect(screen.queryByText('🙋', { includeHiddenElements: true })).toBeNull();

  holdReads();
  await press('내가 쓰는 중이에요');
  expect(mocked(holdItem).mock.calls).toEqual([[{ householdId: 'home', itemId: 'i1', expectedHolderId: null }, 'request-1']]);
  expect(releaseItem).not.toHaveBeenCalled();
  // The read after the command has not answered yet.
  expect(listItemHolds).toHaveBeenCalledTimes(2);
  expect(screen.getByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  // A raised hand beside it, hidden from a screen reader.
  expect(screen.getAllByText('🙋', { includeHiddenElements: true })).toHaveLength(1);
  expect(screen.queryByText('🙋')).toBeNull();
  expect(screen.queryByText(nobodyText)).toBeNull();
  expect(offered()).toEqual(['제자리에 뒀어요']);
  expect([said(), failed()]).toEqual([['쓰는 중으로 표시했어요.'], []]);
  await releaseReads();
  expect(screen.getByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  expect(offered()).toEqual(['제자리에 뒀어요']);
  expect(server.map((hold) => [hold.item_id, hold.holder_id])).toEqual([['i1', 'me-account']]);
});

test('mine: one tap says it is back, and it can be taken again', async () => {
  server = [mark('i1', 'me-account', hoursAgo(24)), mark('i2', 'son-account', hoursAgo(0))];
  await render(card());
  expect(await screen.findByText('내가 쓰는 중 · 어제부터')).toBeTruthy();
  expect(offered()).toEqual(['제자리에 뒀어요']);

  holdReads();
  await press('제자리에 뒀어요');
  expect(mocked(releaseItem).mock.calls).toEqual([[{ householdId: 'home', itemId: 'i1', expectedHolderId: 'me-account' }, 'request-1']]);
  expect(holdItem).not.toHaveBeenCalled();
  expect(listItemHolds).toHaveBeenCalledTimes(2);
  expect(screen.getByText(nobodyText)).toBeTruthy();
  expect(screen.queryByText('내가 쓰는 중 · 어제부터')).toBeNull();
  expect(offered()).toEqual(['내가 쓰는 중이에요']);
  expect([said(), failed()]).toEqual([['제자리에 둔 것으로 표시했어요.'], []]);
  await releaseReads();
  expect(screen.getByText(nobodyText)).toBeTruthy();
  // The other thing's mark is not this card's business.
  expect(server.map((hold) => hold.item_id)).toEqual(['i2']);

  await press('내가 쓰는 중이에요');
  expect(mocked(holdItem).mock.calls).toEqual([[{ householdId: 'home', itemId: 'i1', expectedHolderId: null }, 'request-2']]);
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  expect(said()).toEqual(['쓰는 중으로 표시했어요.']);
});

test("someone else's: I take it over from them, or say it is back for them", async () => {
  server = [mark('i1', 'son-account', hoursAgo(24))];
  const first = await render(card());
  expect(await screen.findByText('하준 쓰는 중 · 어제부터')).toBeTruthy();
  expect(offered()).toEqual(['지금은 내가 써요', '제자리에 돌아왔어요']);
  holdReads();
  await press('지금은 내가 써요');
  expect(mocked(holdItem).mock.calls).toEqual([[{ householdId: 'home', itemId: 'i1', expectedHolderId: 'son-account' }, 'request-1']]);
  expect(screen.getByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  expect(offered()).toEqual(['제자리에 뒀어요']);
  expect([said(), failed()]).toEqual([['지금은 내가 쓰는 것으로 바꿨어요.'], []]);
  await releaseReads();
  expect(screen.getByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  await first.unmount();

  // Someone without a nickname has theirs put back by me.
  const longAgo = `${addDays(householdToday(), -6)}T03:00:00+00:00`;
  server = [mark('i2', 'aunt-account-id', longAgo), mark('i1', 'me-account', hoursAgo(0))];
  await render(card({ itemId: 'i2' }));
  expect(await screen.findByText(`구성원 aunt-acc 쓰는 중 · ${formatDay(addDays(householdToday(), -6))}부터`)).toBeTruthy();
  expect(offered()).toEqual(['지금은 내가 써요', '제자리에 돌아왔어요']);
  await press('제자리에 돌아왔어요');
  expect(mocked(releaseItem).mock.calls).toEqual([[{ householdId: 'home', itemId: 'i2', expectedHolderId: 'aunt-account-id' }, 'request-2']]);
  expect(await screen.findByText(nobodyText)).toBeTruthy();
  expect(said()).toEqual(['제자리에 둔 것으로 표시했어요.']);
  expect(server.map((hold) => hold.item_id)).toEqual(['i1']);
});

test('someone else was first: the card says so, shows who has it now, and the next tap is for them', async () => {
  await render(card());
  await screen.findByRole('button', { name: '내가 쓰는 중이에요' });
  // The son took it since the card was read.
  server = [mark('i1', 'son-account', hoursAgo(0))];
  await press('내가 쓰는 중이에요');
  expect(await screen.findByText('하준 쓰는 중 · 오늘부터')).toBeTruthy();
  expect([said(), failed()]).toEqual([[], [changedText]]);
  expect(screen.getByRole('alert').props.accessibilityLiveRegion).toBe('polite');
  expect(listItemHolds).toHaveBeenCalledTimes(2);
  expect(offered()).toEqual(['지금은 내가 써요', '제자리에 돌아왔어요']);
  expect(server.map((hold) => hold.holder_id)).toEqual(['son-account']);

  await press('지금은 내가 써요');
  expect(mocked(holdItem).mock.calls.at(-1)).toEqual([{ householdId: 'home', itemId: 'i1', expectedHolderId: 'son-account' }, 'request-2']);
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  expect([said(), failed()]).toEqual([['지금은 내가 쓰는 것으로 바꿨어요.'], []]);
  await waitFor(() => expect(listItemHolds).toHaveBeenCalledTimes(3));

  // Dad took it over before I said it was back: his mark stays, and the card shows it.
  server = [mark('i1', 'dad-account', hoursAgo(0))];
  await press('제자리에 뒀어요');
  expect(await screen.findByText('아빠 쓰는 중 · 오늘부터')).toBeTruthy();
  expect([said(), failed()]).toEqual([[], [changedText]]);
  expect(mocked(releaseItem).mock.calls).toEqual([[{ householdId: 'home', itemId: 'i1', expectedHolderId: 'me-account' }, 'request-3']]);
  expect(server.map((hold) => hold.holder_id)).toEqual(['dad-account']);
  expect(listItemHolds).toHaveBeenCalledTimes(4);

  // It came back before I said so for him: the card shows nobody.
  server = [];
  await press('제자리에 돌아왔어요');
  expect(await screen.findByText(nobodyText)).toBeTruthy();
  expect([said(), failed()]).toEqual([[], [changedText]]);
  expect(offered()).toEqual(['내가 쓰는 중이에요']);
});

test('a refusal that changes nothing is said under the buttons, and the mark is not read again', async () => {
  const onGone = jest.fn();
  server = [mark('i1', 'son-account', hoursAgo(24))];
  await render(card({ onGone }));
  await screen.findByRole('button', { name: '지금은 내가 써요' });
  const refusals: [unknown, string][] = [
    [{ code: 'PT409', message: 'HOLDS_FULL' }, '쓰는 중 표시는 한 가족에 100개까지 둘 수 있어요. 제자리에 둔 물건의 표시를 먼저 지워 주세요.'],
    [{ code: '42501', message: 'FORBIDDEN' }, '이 가족 공간의 물건에 접근할 권한이 없어요. 가족 정보를 새로 확인해 주세요.'],
    [{ code: 'PGRST202', message: 'Could not find the function' }, '서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.'],
    [offline(), offlineText],
  ];
  for (const [refusal, words] of refusals) {
    jest.mocked(holdItem).mockRejectedValueOnce(refusal);
    await press('지금은 내가 써요');
    await waitFor(() => expect(failed()).toEqual([words]));
    jest.mocked(releaseItem).mockRejectedValueOnce(refusal);
    await press('제자리에 돌아왔어요');
    await waitFor(() => expect(failed()).toEqual([words]));
    expect(said()).toEqual([]);
  }
  expect(screen.getByText('하준 쓰는 중 · 어제부터')).toBeTruthy();
  expect(offered()).toEqual(['지금은 내가 써요', '제자리에 돌아왔어요']);
  expect(listItemHolds).toHaveBeenCalledTimes(1);
  expect(onGone).not.toHaveBeenCalled();

  // A success takes the failure text away, and a failure the success text.
  await press('제자리에 돌아왔어요');
  expect(await screen.findByText(nobodyText)).toBeTruthy();
  expect([said(), failed()]).toEqual([['제자리에 둔 것으로 표시했어요.'], []]);
  jest.mocked(holdItem).mockRejectedValueOnce(offline());
  await press('내가 쓰는 중이에요');
  await waitFor(() => expect(failed()).toEqual([offlineText]));
  expect(said()).toEqual([]);
});

test('the thing was deleted meanwhile: the screen around the card is told to read it again', async () => {
  const onGone = jest.fn();
  const gone = { code: 'PT404', message: 'NOT_FOUND' };
  const goneText = '물건을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.';
  server = [mark('i1', 'son-account', hoursAgo(0))];
  await render(card({ onGone }));
  await screen.findByRole('button', { name: '지금은 내가 써요' });
  jest.mocked(holdItem).mockRejectedValueOnce(gone);
  await press('지금은 내가 써요');
  await waitFor(() => expect(failed()).toEqual([goneText]));
  expect(onGone).toHaveBeenCalledTimes(1);
  jest.mocked(releaseItem).mockRejectedValueOnce(gone);
  await press('제자리에 돌아왔어요');
  await waitFor(() => expect(onGone).toHaveBeenCalledTimes(2));
  expect(failed()).toEqual([goneText]);
  // The mark is not what changed.
  expect(listItemHolds).toHaveBeenCalledTimes(1);
  // A changed holder is the card's own business.
  server = [];
  await press('지금은 내가 써요');
  await waitFor(() => expect(failed()).toEqual([changedText]));
  expect(onGone).toHaveBeenCalledTimes(2);
});

test('a request whose answer was lost is sent again as it was; taking and putting back never share a request', async () => {
  await render(card());
  await screen.findByRole('button', { name: '내가 쓰는 중이에요' });
  loseAnswer(holdItem);
  await press('내가 쓰는 중이에요');
  await waitFor(() => expect(failed()).toEqual([offlineText]));
  // The server has the mark; the card still shows what it read.
  expect(server.map((hold) => hold.holder_id)).toEqual(['me-account']);
  expect(offered()).toEqual(['내가 쓰는 중이에요']);
  expect(listItemHolds).toHaveBeenCalledTimes(1);
  await press('내가 쓰는 중이에요');
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  expect(requestIds(holdItem)).toEqual(['request-1', 'request-1']);
  expect(mocked(holdItem).mock.calls[1][0]).toEqual({ householdId: 'home', itemId: 'i1', expectedHolderId: null });
  expect([said(), failed()]).toEqual([['쓰는 중으로 표시했어요.'], []]);

  loseAnswer(releaseItem);
  await press('제자리에 뒀어요');
  await waitFor(() => expect(failed()).toEqual([offlineText]));
  expect(server).toEqual([]);
  expect(offered()).toEqual(['제자리에 뒀어요']);
  await press('제자리에 뒀어요');
  expect(await screen.findByText(nobodyText)).toBeTruthy();
  expect(requestIds(releaseItem)).toEqual(['request-2', 'request-2']);
  // An answered request is over: the same tap later is a new one.
  await press('내가 쓰는 중이에요');
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  expect(requestIds(holdItem)).toEqual(['request-1', 'request-1', 'request-3']);
});

test('an answered request is done with: the same words later, after someone else changed the mark, are a new request', async () => {
  const view = await render(card());
  await screen.findByRole('button', { name: '내가 쓰는 중이에요' });
  await press('내가 쓰는 중이에요');
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  // Someone puts it back for me, and I take it again: the same words as before, and the server marks it again.
  server = [];
  await view.rerender(card({ signal: 1 }));
  await screen.findByRole('button', { name: '내가 쓰는 중이에요' });
  await press('내가 쓰는 중이에요');
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  const nobodySeen = { householdId: 'home', itemId: 'i1', expectedHolderId: null };
  expect(mocked(holdItem).mock.calls).toEqual([[nobodySeen, 'request-1'], [nobodySeen, 'request-2']]);
  expect(server.map((hold) => [hold.item_id, hold.holder_id])).toEqual([['i1', 'me-account']]);

  // The son has it and I say it is back; he takes it again, and I say so again.
  server = [mark('i1', 'son-account', hoursAgo(0))];
  await view.rerender(card({ signal: 2 }));
  await screen.findByText(/^하준 쓰는 중 · /);
  await press('제자리에 돌아왔어요');
  expect(await screen.findByText(nobodyText)).toBeTruthy();
  server = [mark('i1', 'son-account', hoursAgo(0))];
  await view.rerender(card({ signal: 3 }));
  await screen.findByText(/^하준 쓰는 중 · /);
  await press('제자리에 돌아왔어요');
  expect(await screen.findByText(nobodyText)).toBeTruthy();
  const sonSeen = { householdId: 'home', itemId: 'i1', expectedHolderId: 'son-account' };
  expect(mocked(releaseItem).mock.calls).toEqual([[sonSeen, 'request-3'], [sonSeen, 'request-4']]);
  expect(server).toEqual([]);
});

test('taking over and putting back for the same holder are two requests', async () => {
  server = [mark('i1', 'son-account', hoursAgo(0))];
  await render(card());
  await screen.findByRole('button', { name: '지금은 내가 써요' });
  // Neither arrives.
  jest.mocked(holdItem).mockRejectedValueOnce(offline());
  await press('지금은 내가 써요');
  await waitFor(() => expect(failed()).toEqual([offlineText]));
  jest.mocked(releaseItem).mockRejectedValueOnce(offline());
  await press('제자리에 돌아왔어요');
  await waitFor(() => expect(releaseItem).toHaveBeenCalledTimes(1));
  await settle();
  expect([requestIds(holdItem), requestIds(releaseItem)]).toEqual([['request-1'], ['request-2']]);
  // The same words for the same command again keep the id; the other command's got a new one.
  jest.mocked(releaseItem).mockRejectedValueOnce(offline());
  await press('제자리에 돌아왔어요');
  await waitFor(() => expect(releaseItem).toHaveBeenCalledTimes(2));
  await settle();
  await press('지금은 내가 써요');
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  expect([requestIds(holdItem), requestIds(releaseItem)]).toEqual([['request-1', 'request-3'], ['request-2', 'request-2']]);
});

test('while a request is on its way the buttons wait, and another tap sends nothing', async () => {
  server = [mark('i1', 'son-account', hoursAgo(24))];
  await render(card());
  await screen.findByRole('button', { name: '지금은 내가 써요' });
  for (const name of offered()) expect(screen.getByRole('button', { name })).not.toBeDisabled();
  const letThrough = pause(holdItem);
  await press('지금은 내가 써요');
  for (const name of ['지금은 내가 써요', '제자리에 돌아왔어요']) expect(screen.getByRole('button', { name })).toBeDisabled();
  await press('제자리에 돌아왔어요');
  await press('지금은 내가 써요');
  expect([mocked(holdItem).mock.calls.length, mocked(releaseItem).mock.calls.length]).toEqual([1, 0]);
  // Nothing is said and nothing shown changes until the answer comes.
  expect(screen.getByText('하준 쓰는 중 · 어제부터')).toBeTruthy();
  expect([said(), failed()]).toEqual([[], []]);
  await letThrough();
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  expect(screen.getByRole('button', { name: '제자리에 뒀어요' })).not.toBeDisabled();

  // What was said for the last request is gone while the next is on its way.
  expect(said()).toEqual(['지금은 내가 쓰는 것으로 바꿨어요.']);
  const letBack = pause(releaseItem);
  await press('제자리에 뒀어요');
  expect(screen.getByRole('button', { name: '제자리에 뒀어요' })).toBeDisabled();
  expect([said(), failed()]).toEqual([[], []]);
  await press('제자리에 뒀어요');
  expect(releaseItem).toHaveBeenCalledTimes(1);
  await letBack();
  expect(await screen.findByText(nobodyText)).toBeTruthy();
  expect(screen.getByRole('button', { name: '내가 쓰는 중이에요' })).not.toBeDisabled();
  expect(said()).toEqual(['제자리에 둔 것으로 표시했어요.']);
  const letTake = pause(holdItem);
  await press('내가 쓰는 중이에요');
  expect(screen.getByRole('button', { name: '내가 쓰는 중이에요' })).toBeDisabled();
  expect([said(), failed()]).toEqual([[], []]);
  await letTake();
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();

  // So is a failure: it is not left standing over a request that may yet pass.
  jest.mocked(releaseItem).mockRejectedValueOnce(offline());
  await press('제자리에 뒀어요');
  await waitFor(() => expect(failed()).toEqual([offlineText]));
  const letRetry = pause(releaseItem);
  await press('제자리에 뒀어요');
  expect([said(), failed()]).toEqual([[], []]);
  await letRetry();
  expect(await screen.findByText(nobodyText)).toBeTruthy();
  jest.mocked(holdItem).mockRejectedValueOnce(offline());
  await press('내가 쓰는 중이에요');
  await waitFor(() => expect(failed()).toEqual([offlineText]));
  const letAgain = pause(holdItem);
  await press('내가 쓰는 중이에요');
  expect([said(), failed()]).toEqual([[], []]);
  await letAgain();
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
});

test('the mark is read again when the screen comes back; an answer from before a tap does not undo it', async () => {
  const shown = await render(card({ signal: 0 }));
  await screen.findByRole('button', { name: '내가 쓰는 중이에요' });
  server = [mark('i1', 'son-account', hoursAgo(24))];
  await shown.rerender(card({ signal: 0 }));
  await settle();
  expect(listItemHolds).toHaveBeenCalledTimes(1);
  await shown.rerender(card({ signal: 1 }));
  expect(await screen.findByText('하준 쓰는 중 · 어제부터')).toBeTruthy();
  expect(listItemHolds).toHaveBeenCalledTimes(2);

  // A read begins and waits; what it will answer is from before the tap.
  holdReads();
  await shown.rerender(card({ signal: 2 }));
  expect(listItemHolds).toHaveBeenCalledTimes(3);
  expect(screen.getByText('하준 쓰는 중 · 어제부터')).toBeTruthy();
  await press('지금은 내가 써요');
  expect(screen.getByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  expect(listItemHolds).toHaveBeenCalledTimes(4);
  await releaseReads();
  expect(screen.getByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  expect(screen.queryByText('하준 쓰는 중 · 어제부터')).toBeNull();
  expect(offered()).toEqual(['제자리에 뒀어요']);

  // Another thing: its own mark, read for it.
  server = [mark('i2', 'dad-account', hoursAgo(0)), ...server];
  await shown.rerender(card({ signal: 2, itemId: 'i2' }));
  expect(await screen.findByText('아빠 쓰는 중 · 오늘부터')).toBeTruthy();
  expect(listItemHolds).toHaveBeenLastCalledWith('home', 'i2');
  // Another household: asked of it.
  await shown.rerender(card({ signal: 2, itemId: 'i2', householdId: 'other-home' }));
  await waitFor(() => expect(listItemHolds).toHaveBeenLastCalledWith('other-home', 'i2'));
});

test('an answer without a moment, or with a mark of another thing, still shows the thing as mine since today', async () => {
  await render(card());
  await screen.findByRole('button', { name: '내가 쓰는 중이에요' });
  const usual = mocked(holdItem).getMockImplementation()!;
  mocked(holdItem).mockImplementationOnce(async (...given: unknown[]) => { await usual(...given); return { heldAt: '' }; });
  holdReads();
  await press('내가 쓰는 중이에요');
  expect(screen.getByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  await releaseReads();
  expect(screen.getByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();

  // A read that answers with more than this thing's mark: only this thing's counts.
  jest.mocked(listItemHolds).mockResolvedValueOnce([mark('i2', 'dad-account', hoursAgo(0)), mark('i1', 'son-account', hoursAgo(24))]);
  const other = await render(card({ signal: 5 }));
  expect(await other.findByText('하준 쓰는 중 · 어제부터')).toBeTruthy();
  jest.mocked(listItemHolds).mockResolvedValueOnce([mark('i2', 'dad-account', hoursAgo(0))]);
  const third = await render(card({ signal: 6 }));
  expect(await third.findByText(nobodyText)).toBeTruthy();
});

const rows = () => screen.getAllByRole('button').map((node) => node.props.accessibilityLabel as string | undefined).filter((label) => label?.includes(', '));
test('the items tab lists what is in use: the latest first, three at first, each leading to its thing', async () => {
  const onOpen = jest.fn();
  const five = [
    mark('i1', 'son-account', hoursAgo(0)), mark('i2', 'me-account', hoursAgo(24)), mark('i3', 'dad-account', hoursAgo(24)),
    mark('i4', 'aunt-account-id', hoursAgo(0)), mark('i5', 'son-account', hoursAgo(0), ''),
  ];
  const shown = await render(<ItemsInUse holds={[]} onOpen={onOpen} />);
  expect(screen.toJSON()).toBeNull();

  await shown.rerender(<ItemsInUse holds={five.slice(0, 1)} onOpen={onOpen} />);
  expect(screen.getByRole('header').props.children).toBe('쓰는 중인 물건 1개');
  expect(rows()).toEqual(['가위, 하준 쓰는 중 · 오늘부터']);
  expect(screen.getAllByRole('button')).toHaveLength(1);

  await shown.rerender(<ItemsInUse holds={five.slice(0, 3)} onOpen={onOpen} />);
  expect(screen.getByRole('header').props.children).toBe('쓰는 중인 물건 3개');
  const firstThree = ['가위, 하준 쓰는 중 · 오늘부터', '충전기, 내가 쓰는 중 · 어제부터', '드라이버, 아빠 쓰는 중 · 어제부터'];
  expect(rows()).toEqual(firstThree);
  // Three fit: there is nothing more to see.
  expect(screen.getAllByRole('button')).toHaveLength(3);

  await shown.rerender(<ItemsInUse holds={five} onOpen={onOpen} />);
  expect(screen.getByRole('header').props.children).toBe('쓰는 중인 물건 5개');
  expect(rows()).toEqual(firstThree);
  await press('모두 보기 (5개)');
  // A mark without a name still leads to its thing.
  expect(rows()).toEqual([...firstThree, '우산, 구성원 aunt-acc 쓰는 중 · 오늘부터', '물건, 하준 쓰는 중 · 오늘부터']);
  expect(screen.queryByRole('button', { name: '모두 보기 (5개)' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '물건, 하준 쓰는 중 · 오늘부터' }));
  await fireEvent.press(screen.getByRole('button', { name: '충전기, 내가 쓰는 중 · 어제부터' }));
  expect(onOpen.mock.calls).toEqual([['i5'], ['i2']]);
  await press('처음 몇 개만 보기');
  expect(rows()).toEqual(firstThree);
  expect(screen.getByRole('button', { name: '모두 보기 (5개)' })).toBeTruthy();
  // Each row has the raised hand, hidden from a screen reader.
  expect(screen.getAllByText('🙋', { includeHiddenElements: true })).toHaveLength(3);
  expect(screen.queryByText('🙋')).toBeNull();
});

const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const trail = [{ id: 'living', name: '거실' }];
const summary = (id: string, extra: Partial<ItemSummary> = {}): ItemSummary => ({
  id, location_id: 'living', name: thingNames[id] ?? id, category: 'OTHER', quantity: 1, tags: [], version: 1, updated_at: '2026-12-11T01:00:00+00:00',
  location_path: trail, total_count: 3, ...extra,
});
const page = (...items: ItemSummary[]) => ({ rows: items, next: null });

test('the item list says who has a thing first in its row; without marks the rows are as they were', async () => {
  const onOpen = jest.fn();
  const mode = { kind: 'browse' as const, onOpen, onAdd: jest.fn(), onLocations: jest.fn() };
  jest.mocked(listItems).mockResolvedValue(page(summary('remote', { category: 'APPLIANCE' }), summary('battery', { quantity: 4 }), summary('i1')));
  const marks = new Map([['battery', '하준 쓰는 중'], ['i1', '내가 쓰는 중'], ['elsewhere', '아빠 쓰는 중']]);
  const shown = await render(wrap(<ItemList householdId="home" mode={mode} marks={marks} />));
  expect(await screen.findByRole('button', { name: '건전지, 하준 쓰는 중 · 거실 · 기타 · 4개' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '가위, 내가 쓰는 중 · 거실 · 기타' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '리모컨, 거실 · 가전' })).toBeTruthy();
  // What the row shows is what it says.
  expect(within(screen.getByRole('button', { name: '건전지, 하준 쓰는 중 · 거실 · 기타 · 4개' })).getByText('하준 쓰는 중 · 거실 · 기타 · 4개')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '건전지, 하준 쓰는 중 · 거실 · 기타 · 4개' }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'battery' }));
  // The list itself does not ask who has what.
  expect(listItemHolds).not.toHaveBeenCalled();

  await shown.rerender(wrap(<ItemList householdId="home" mode={mode} marks={new Map()} />));
  expect(screen.getByRole('button', { name: '건전지, 거실 · 기타 · 4개' })).toBeTruthy();
  await shown.rerender(wrap(<ItemList householdId="home" mode={mode} />));
  expect(screen.getByRole('button', { name: '건전지, 거실 · 기타 · 4개' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '가위, 거실 · 기타' })).toBeTruthy();
});

const living: Location = {
  id: 'living', parent_id: null, name: '거실', kind: 'ROOM', description: null, version: 1, child_count: 0, item_count: 3, total_item_count: 3, path: [],
};
const chipText = (name: string) => within(screen.getByRole('button', { name })).getAllByText(/./, { includeHiddenElements: true }).map((node) => node.props.children);

test('a place says on each chip who has the thing, and goes on without that when it cannot be read', async () => {
  const onOpen = jest.fn();
  server = [mark('battery', 'son-account', hoursAgo(0)), mark('elsewhere', 'dad-account', hoursAgo(0)), mark('remote', 'me-account', hoursAgo(24))];
  jest.mocked(listItems).mockResolvedValue(page(summary('battery', { quantity: 4 }), summary('remote', { category: 'APPLIANCE' }), summary('i1')));
  const view = (signal: number, householdId = 'home') => wrap(<LocationItems householdId={householdId} location={living} signal={signal} onOpen={onOpen} onAdd={jest.fn()} />);
  const shown = await render(view(0));
  expect(await screen.findByRole('button', { name: '건전지, 하준 쓰는 중 · 기타 · 4개' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '리모컨, 내가 쓰는 중 · 가전' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '가위, 기타' })).toBeTruthy();
  // The picture is a raised hand, and the chip says who in a note after the name (it stays when a long name is cut);
  // the others keep their category's picture.
  expect(chipText('건전지, 하준 쓰는 중 · 기타 · 4개')).toEqual(['🙋', '건전지 ×4', '· 하준 쓰는 중']);
  expect(chipText('리모컨, 내가 쓰는 중 · 가전')).toEqual(['🙋', '리모컨', '· 내가 쓰는 중']);
  expect(chipText('가위, 기타')).toEqual(['🧺', '가위']);
  // Every mark of the household is asked for once, not one thing's.
  expect(mocked(listItemHolds).mock.calls).toEqual([['home', null]]);
  await fireEvent.press(screen.getByRole('button', { name: '건전지, 하준 쓰는 중 · 기타 · 4개' }));
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'battery' }));

  // Coming back to the place reads them again.
  server = [mark('i1', 'dad-account', hoursAgo(0))];
  await shown.rerender(view(1));
  expect(await screen.findByRole('button', { name: '가위, 아빠 쓰는 중 · 기타' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '건전지, 기타 · 4개' })).toBeTruthy();
  expect(chipText('건전지, 기타 · 4개')).toEqual(['🧺', '건전지 ×4']);
  expect(chipText('리모컨, 가전')).toEqual(['🔌', '리모컨']);
  expect(listItemHolds).toHaveBeenCalledTimes(2);

  // Before the server has the feature: the chips as they were, and no failure text for it.
  jest.mocked(listItemHolds).mockRejectedValue({ code: 'PGRST202', message: 'Could not find the function' });
  await shown.rerender(view(1, 'other-home'));
  expect(await screen.findByRole('button', { name: '가위, 기타' })).toBeTruthy();
  await waitFor(() => expect(listItemHolds).toHaveBeenLastCalledWith('other-home', null));
  await settle();
  expect(screen.getByRole('button', { name: '건전지, 기타 · 4개' })).toBeTruthy();
  expect(screen.queryByText('🙋', { includeHiddenElements: true })).toBeNull();
  expect(failed()).toEqual([]);
});

const item = (extra: Partial<Item> = {}): Item => ({
  id: 'remote', location_id: 'living', name: '리모컨', category: 'APPLIANCE', quantity: 1, tags: [], version: 2,
  updated_at: '2026-12-11T01:00:00+00:00', location_path: trail, description: null, brand: null, model_name: null, purchase_date: null,
  created_at: '2026-12-10T01:00:00+00:00', last_verified_at: '2026-12-10T01:00:00+00:00', last_verified_by: 'dad-account', ...extra,
});

test('ITM-003 says who is using the thing under where it is; marking leaves the item as it was, and a deleted one closes', async () => {
  const onClose = jest.fn();
  jest.mocked(getItem).mockResolvedValue(item());
  jest.mocked(verifyItemLocation).mockResolvedValue({ household_id: 'home', item_id: 'remote', version: 2, verified_at: hoursAgo(0) });
  server = [mark('remote', 'son-account', hoursAgo(24)), mark('i1', 'dad-account', hoursAgo(0))];
  const view = (signal: number) => wrap(<ItemDetail householdId="home" itemId="remote" refreshSignal={signal} onEdit={jest.fn()} onOpenLocation={jest.fn()} onClose={onClose} />);
  const shown = await render(view(0));
  expect(await screen.findByText('하준 쓰는 중 · 어제부터')).toBeTruthy();
  expect(mocked(listItemHolds).mock.calls).toEqual([['home', 'remote']]);
  expect(screen.getAllByRole('header').map((node) => node.props.children)).toEqual(['리모컨', '지금 쓰는 사람', '물건 정보', '물건 삭제']);

  await press('지금은 내가 써요');
  expect(mocked(holdItem).mock.calls).toEqual([[{ householdId: 'home', itemId: 'remote', expectedHolderId: 'son-account' }, 'request-1']]);
  expect(await screen.findByText('내가 쓰는 중 · 오늘부터')).toBeTruthy();
  await waitFor(() => expect(listItemHolds).toHaveBeenCalledTimes(2));
  // The item is not read again for that: its place, its version and its last check are not the mark's business.
  expect(getItem).toHaveBeenCalledTimes(1);
  expect(screen.getByText('위치: 거실')).toBeTruthy();

  // The detail reads the item again (a check of its place, a return to the screen): so is the mark.
  server = [mark('remote', 'dad-account', hoursAgo(0))];
  await press('이 위치에 있어요');
  expect(await screen.findByText('아빠 쓰는 중 · 오늘부터')).toBeTruthy();
  expect(listItemHolds).toHaveBeenCalledTimes(3);
  // A check of the place asked the item twice: right before, and after.
  expect(getItem).toHaveBeenCalledTimes(3);
  server = [];
  await shown.rerender(view(1));
  expect(await screen.findByText(nobodyText)).toBeTruthy();
  expect(listItemHolds).toHaveBeenCalledTimes(4);
  expect(getItem).toHaveBeenCalledTimes(4);

  // Deleted by someone else meanwhile: the mark's refusal makes the detail read the item, which is gone.
  jest.mocked(holdItem).mockRejectedValueOnce({ code: 'PT404', message: 'NOT_FOUND' });
  jest.mocked(getItem).mockRejectedValue({ code: 'PT404', message: 'NOT_FOUND' });
  await press('내가 쓰는 중이에요');
  await fireEvent.press(await screen.findByRole('button', { name: '물건 목록으로' }));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('지금 쓰는 사람')).toBeNull();
  expect(failed()).toEqual(['물건을 찾을 수 없어요. 삭제됐거나 더 이상 접근할 수 없어요.']);
});
