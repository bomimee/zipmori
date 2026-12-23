import type { ReactElement } from 'react';
import { AppState, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { WishView } from '../WishView';
import {
  changeFamilyWish, createWishRequestId, getFamilyWish, grantFamilyWish, makeFamilyWish, removeFamilyWish,
  type FamilyWish, type GrantedWish, type WishBoard, type WishReceipt,
} from '../wish';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
const mockNames = new Map([['dad-account', '아빠']]);
jest.mock('@/features/household/MemberNames', () => ({
  ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: () => mockNames,
}));
jest.mock('../wish', () => ({
  ...jest.requireActual('../wish'), getFamilyWish: jest.fn(), makeFamilyWish: jest.fn(), changeFamilyWish: jest.fn(),
  removeFamilyWish: jest.fn(), grantFamilyWish: jest.fn(), createWishRequestId: jest.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}
// Now is today in the household, a day ago is yesterday there.
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const wish = (extra: Partial<FamilyWish> = {}): FamilyWish => ({
  id: 'w1', title: '치킨 파티', hearts_needed: 100, hearts: 37, created_by: 'dad-account', created_at: hoursAgo(24), version: 3, ...extra,
});
const came = (id: string, title: string, hearts_needed = 30, ago = 0): GrantedWish => ({
  id, title, hearts_needed, created_at: hoursAgo(ago + 48), granted_at: hoursAgo(ago),
});
const board = (open: FamilyWish | null, granted: GrantedWish[] = [], daily_limit = 10): WishBoard => ({ daily_limit, wish: open, granted });
const receipt = (extra: Partial<WishReceipt> = {}): WishReceipt => ({
  household_id: 'home', id: 'w1', title: '치킨 파티', hearts_needed: 100, version: 4, granted_at: null, ...extra,
});
const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const show = (element: ReactElement) => render(wrap(element));
const button = (name: string) => screen.getByRole('button', { name });
const waitingButton = (name: string) => screen.getByRole('button', { name, disabled: true });
const noButton = (name: string) => expect(screen.queryByRole('button', { name })).toBeNull();
const field = () => screen.getByLabelText('소원');
const hearts = (label: string, checked?: boolean) => within(screen.getByLabelText('필요한 하트')).getByRole('radio', { name: label, checked });
const header = (name: string) => screen.queryByRole('header', { name });
const cameTrue = () => screen.queryAllByLabelText(/ 이룸$/).map((row) => row.props.accessibilityLabel);

type Host = ReturnType<typeof screen.getByTestId>;
const indicator = (node: Host): Host | null => {
  if (node.props.role === 'presentation') return node;
  for (const child of node.children) {
    const found = typeof child === 'string' ? null : indicator(child);
    if (found) return found;
  }
  return null;
};
// The bar is for the eye only. Its filled part is the indicator's width, 1% at nothing and 100% when full. Under jest
// the animated style holds it, as the width or as the spring that ends there. It is read from a bar that has just come:
// the jest clock does not carry a spring from one value to the next.
function bar() {
  const filled = indicator(screen.getByTestId('wish-bar', { includeHiddenElements: true }));
  const { width } = filled?.props.jestAnimatedStyle?.value ?? StyleSheet.flatten(filled?.props.style);
  const percent = width !== null && typeof width === 'object' ? Number(width.toValue) : Number.parseFloat(String(width));
  return Math.round((percent - 1) / 0.99);
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let made = 0;
  jest.mocked(createWishRequestId).mockImplementation(() => `request-${++made}`);
});
afterEach(() => { jest.restoreAllMocks(); });

test('S23-E with no wish yet the household writes one down with the hearts it takes; nothing more is sent while the answer and the new board are on their way', async () => {
  const making = deferred<WishReceipt>();
  const next = deferred<WishBoard>();
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(null)).mockReturnValueOnce(next.promise);
  jest.mocked(makeFamilyWish).mockReturnValueOnce(making.promise);
  await show(<WishView householdId="home" />);
  expect(await screen.findByRole('header', { name: '가족 소원 정하기' })).toBeTruthy();
  expect(getFamilyWish).toHaveBeenCalledWith('home');
  expect([header('지금 소원'), header('이룬 소원')]).toEqual([null, null]);
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText('가족이 함께 이루고 싶은 일을 하나 정해요. 소원을 정한 뒤에 모은 하트가 다 차면 이룰 수 있어요. 하트는 쓰이지 않고 스티커북에 그대로 남아요.')).toBeTruthy();
  expect(field().props.value).toBe('');
  expect(field().props.maxLength).toBe(40);
  noButton('고치기 취소');
  // 100 hearts unless chosen otherwise: ten days at ten a day.
  expect(hearts('100개', true)).toBeTruthy();
  expect(screen.getByText('하루에 하트 10개까지 모여서, 100개는 빨라도 10일이 걸려요.')).toBeTruthy();
  await fireEvent.press(hearts('30개'));
  expect(hearts('30개', true)).toBeTruthy();
  expect(hearts('100개', false)).toBeTruthy();
  expect(screen.getByText('하루에 하트 10개까지 모여서, 30개는 빨라도 3일이 걸려요.')).toBeTruthy();

  // Nothing written: said beside the field, nothing sent. Typing takes the remark away.
  await fireEvent.press(button('소원 정하기'));
  expect(screen.getByRole('alert')).toHaveTextContent('소원을 적어 주세요.');
  expect(makeFamilyWish).not.toHaveBeenCalled();
  await fireEvent.changeText(field(), '  치킨 파티 ');
  expect(screen.queryByRole('alert')).toBeNull();

  await fireEvent.press(button('소원 정하기'));
  expect(jest.mocked(makeFamilyWish).mock.calls).toEqual([[{ householdId: 'home', title: '치킨 파티', heartsNeeded: 30 }, 'request-1']]);
  // While it is being saved the form waits.
  await fireEvent.press(waitingButton('정하는 중…'));
  expect(field().props.editable).toBe(false);
  expect(within(screen.getByLabelText('필요한 하트')).getByRole('radio', { name: '50개', disabled: true })).toBeTruthy();
  await act(async () => { making.resolve(receipt({ id: 'w-new', hearts_needed: 30, version: 1 })); });
  expect(await screen.findByRole('status')).toHaveTextContent('소원을 정했어요: 치킨 파티');
  // The board is read again; until it arrives the form still waits, so the wish is not made twice.
  expect(getFamilyWish).toHaveBeenCalledTimes(2);
  await fireEvent.press(waitingButton('소원 정하기'));
  expect(makeFamilyWish).toHaveBeenCalledTimes(1);

  await act(async () => { next.resolve(board(wish({ id: 'w-new', hearts_needed: 30, hearts: 0, created_by: 'me-account', created_at: hoursAgo(0), version: 1 }))); });
  expect(await screen.findByRole('header', { name: '지금 소원' })).toBeTruthy();
  expect(header('가족 소원 정하기')).toBeNull();
  expect(screen.getByText('치킨 파티')).toBeTruthy();
  expect(screen.getByLabelText('하트 30개 가운데 0개를 모았어요.')).toBeTruthy();
  expect(screen.getByText('0 / 30')).toBeTruthy();
  expect(bar()).toBe(0);
  expect(screen.getByText('하트 30개를 더 모으면 소원을 이룰 수 있어요.')).toBeTruthy();
  expect(screen.getByText('내가 적은 소원이에요. 오늘부터 모은 하트를 세요.')).toBeTruthy();
  noButton('소원을 이뤘어요');
  // The answer stays, and the wish can be changed or taken away again.
  expect(screen.getByRole('status')).toHaveTextContent('소원을 정했어요: 치킨 파티');
  expect(screen.getByRole('button', { name: '소원 고치기', disabled: false })).toBeTruthy();
  expect(screen.getByRole('button', { name: '소원 지우기', disabled: false })).toBeTruthy();
});

test('the open wish shows what it says, who wrote it, since when and how far along it is; anyone changes what it says and takes', async () => {
  const changing = deferred<WishReceipt>();
  const next = deferred<WishBoard>();
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(wish())).mockReturnValueOnce(next.promise);
  jest.mocked(changeFamilyWish).mockReturnValueOnce(changing.promise);
  await show(<WishView householdId="home" />);
  expect(await screen.findByRole('header', { name: '지금 소원' })).toBeTruthy();
  expect(header('가족 소원 정하기')).toBeNull();
  expect(screen.getByText('치킨 파티')).toBeTruthy();
  // One element for a screen reader: the sentence, not the loose numbers inside it.
  expect(screen.getByLabelText('하트 100개 가운데 37개를 모았어요.').props.accessible).toBe(true);
  expect(screen.getByText('37 / 100')).toBeTruthy();
  expect(bar()).toBe(37);
  // The sentence above says it to a screen reader; the bar and the gift are for the eye.
  // The bar is for the eye only: the web hides it by aria-hidden, and phones take the same prop.
  expect(screen.queryByTestId('wish-bar')).toBeNull();
  expect(screen.getByTestId('wish-bar', { includeHiddenElements: true }).props['aria-hidden']).toBe(true);
  expect(screen.queryByText('🎁')).toBeNull();
  expect(screen.getByText('🎁', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getByText('하트 63개를 더 모으면 소원을 이룰 수 있어요.')).toBeTruthy();
  expect(screen.getByText('아빠님이 적은 소원이에요. 어제부터 모은 하트를 세요.')).toBeTruthy();
  noButton('소원을 이뤘어요');
  expect(screen.queryByLabelText('소원')).toBeNull();

  // The form starts from the wish as it is, and the other buttons make way for it.
  await fireEvent.press(button('소원 고치기'));
  expect(field().props.value).toBe('치킨 파티');
  expect(hearts('100개', true)).toBeTruthy();
  expect(screen.getByText('하루에 하트 10개까지 모여서, 100개는 빨라도 10일이 걸려요.')).toBeTruthy();
  for (const gone of ['소원 고치기', '소원 지우기', '소원 정하기']) noButton(gone);
  // Cancel closes it and sends nothing; opened again it starts from the wish, not from what was typed.
  await fireEvent.changeText(field(), '피자 파티');
  await fireEvent.press(button('고치기 취소'));
  expect(screen.queryByLabelText('소원')).toBeNull();
  expect(button('소원 지우기')).toBeTruthy();
  await fireEvent.press(button('소원 고치기'));
  expect(field().props.value).toBe('치킨 파티');

  await fireEvent.changeText(field(), ' ');
  await fireEvent.press(button('고친 소원 저장'));
  expect(screen.getByRole('alert')).toHaveTextContent('소원을 적어 주세요.');
  expect(changeFamilyWish).not.toHaveBeenCalled();
  await fireEvent.changeText(field(), ' 피자 파티');
  await fireEvent.press(hearts('50개'));
  await fireEvent.press(button('고친 소원 저장'));
  expect(jest.mocked(changeFamilyWish).mock.calls).toEqual([[
    { householdId: 'home', wishId: 'w1', expectedVersion: 3, title: '피자 파티', heartsNeeded: 50 }, 'request-1']]);
  expect(waitingButton('저장하는 중…')).toBeTruthy();
  expect(waitingButton('고치기 취소')).toBeTruthy();
  await act(async () => { changing.resolve(receipt({ title: '피자 파티', hearts_needed: 50 })); });
  expect(await screen.findByRole('status')).toHaveTextContent('소원을 고쳤어요: 피자 파티');
  // The form closes, and the card waits for the board read again.
  expect(screen.queryByLabelText('소원')).toBeNull();
  expect(getFamilyWish).toHaveBeenCalledTimes(2);
  expect(waitingButton('소원 고치기')).toBeTruthy();
  expect(waitingButton('소원 지우기')).toBeTruthy();
  await act(async () => { next.resolve(board(wish({ title: '피자 파티', hearts_needed: 50, version: 4 }))); });
  expect(await screen.findByText('피자 파티')).toBeTruthy();
  expect(screen.queryByText('치킨 파티')).toBeNull();
  // The hearts gathered stay.
  expect(screen.getByText('37 / 50')).toBeTruthy();
  expect(screen.getByRole('button', { name: '소원 고치기', disabled: false })).toBeTruthy();
});

test('taking the wish away asks first and says what stays; confirmed, it is gone and a new wish can be written', async () => {
  const removing = deferred<void>();
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(wish(), [came('w0', '영화 보러 가기')])).mockResolvedValueOnce(board(null, [came('w0', '영화 보러 가기')]));
  jest.mocked(removeFamilyWish).mockReturnValueOnce(removing.promise);
  await show(<WishView householdId="home" />);
  const confirm = "'치킨 파티' 소원을 지울까요? 모은 하트와 스티커는 그대로예요. 지운 소원은 이룬 소원에 남지 않고, 새 소원은 하트를 0개부터 모아요.";
  await fireEvent.press(await screen.findByRole('button', { name: '소원 지우기' }));
  expect(screen.getByText(confirm)).toBeTruthy();
  for (const gone of ['소원 고치기', '소원 지우기']) noButton(gone);
  await fireEvent.press(button('지우기 취소'));
  expect(screen.queryByText(confirm)).toBeNull();
  expect(button('소원 고치기')).toBeTruthy();
  expect(removeFamilyWish).not.toHaveBeenCalled();

  await fireEvent.press(button('소원 지우기'));
  await fireEvent.press(button('지우기 확정'));
  expect(jest.mocked(removeFamilyWish).mock.calls).toEqual([[{ householdId: 'home', wishId: 'w1', expectedVersion: 3 }, 'request-1']]);
  expect(waitingButton('지우는 중…')).toBeTruthy();
  expect(waitingButton('지우기 취소')).toBeTruthy();
  await act(async () => { removing.resolve(); });
  expect(await screen.findByRole('status')).toHaveTextContent('소원을 지웠어요: 치킨 파티');
  expect(await screen.findByRole('header', { name: '가족 소원 정하기' })).toBeTruthy();
  expect(header('지금 소원')).toBeNull();
  expect(screen.queryByText(confirm)).toBeNull();
  expect(field().props.value).toBe('');
  // The wishes that came true are as they were.
  expect(cameTrue()).toEqual(['영화 보러 가기, 하트 30개 · 오늘 이룸']);
});

test('once every heart is gathered anyone says the wish came true; it joins the wishes that came true and the next one can be written', async () => {
  const granting = deferred<WishReceipt>();
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(wish({ hearts: 140 }), [came('w0', '영화 보러 가기', 30, 24)]))
    .mockResolvedValueOnce(board(null, [came('w1', '치킨 파티', 100), came('w0', '영화 보러 가기', 30, 24)]));
  jest.mocked(grantFamilyWish).mockReturnValueOnce(granting.promise);
  await show(<WishView householdId="home" />);
  // More hearts than it takes read as full.
  expect(await screen.findByText('100 / 100')).toBeTruthy();
  expect(screen.getByLabelText('하트 100개 가운데 100개를 모았어요.')).toBeTruthy();
  expect(bar()).toBe(100);
  expect(screen.getByText('하트를 다 모았어요! 가족과 함께 소원을 이룬 다음 눌러 주세요.')).toBeTruthy();
  expect(screen.queryByText(/더 모으면/)).toBeNull();
  expect(header('이룬 소원')).toBeTruthy();
  expect(cameTrue()).toEqual(['영화 보러 가기, 하트 30개 · 어제 이룸']);
  expect(screen.queryByText(/최근에 이룬 소원/)).toBeNull();

  expect(screen.getByText('🎉 소원을 이뤘어요')).toBeTruthy();
  await fireEvent.press(button('소원을 이뤘어요'));
  expect(jest.mocked(grantFamilyWish).mock.calls).toEqual([[{ householdId: 'home', wishId: 'w1', expectedVersion: 3 }, 'request-1']]);
  expect(waitingButton('기록하는 중')).toBeTruthy();
  expect(screen.getByText('기록하는 중…')).toBeTruthy();
  expect(waitingButton('소원 고치기')).toBeTruthy();
  expect(waitingButton('소원 지우기')).toBeTruthy();
  await act(async () => { granting.resolve(receipt({ granted_at: hoursAgo(0) })); });
  expect(await screen.findByRole('status')).toHaveTextContent('소원을 이뤘어요! 축하해요: 치킨 파티');
  expect(await screen.findByRole('header', { name: '가족 소원 정하기' })).toBeTruthy();
  expect(header('지금 소원')).toBeNull();
  // The latest first, as the server lists them.
  expect(cameTrue()).toEqual(['치킨 파티, 하트 100개 · 오늘 이룸', '영화 보러 가기, 하트 30개 · 어제 이룸']);
  expect(within(screen.getByLabelText('이룬 소원')).getByText('치킨 파티')).toBeTruthy();
  expect(within(screen.getByLabelText('이룬 소원')).getByText('하트 100개 · 오늘 이룸')).toBeTruthy();
  expect(removeFamilyWish).not.toHaveBeenCalled();
  expect(changeFamilyWish).not.toHaveBeenCalled();
});

test('a wish is ready only with every heart: one short of them there is nothing to press yet', async () => {
  jest.mocked(getFamilyWish).mockResolvedValue(board(wish({ hearts: 99 })));
  await show(<WishView householdId="home" />);
  expect(await screen.findByText('99 / 100')).toBeTruthy();
  expect(screen.getByText('하트 1개를 더 모으면 소원을 이룰 수 있어요.')).toBeTruthy();
  expect(bar()).toBe(99);
  noButton('소원을 이뤘어요');
  expect(header('이룬 소원')).toBeNull();
});

test('someone else was first: the refusal is said, the form closes and the board as it is now is shown; the next command is a new request', async () => {
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(wish()))
    .mockResolvedValueOnce(board(wish({ title: '놀이공원', hearts_needed: 200, version: 4 })))
    .mockResolvedValue(board(wish({ title: '놀이공원 가기', hearts_needed: 200, version: 5 })));
  jest.mocked(changeFamilyWish).mockRejectedValueOnce({ code: 'PT409', message: 'WISH_CHANGED' }).mockResolvedValueOnce(receipt({ version: 5 }));
  await show(<WishView householdId="home" />);
  await fireEvent.press(await screen.findByRole('button', { name: '소원 고치기' }));
  await fireEvent.changeText(field(), '피자 파티');
  await fireEvent.press(button('고친 소원 저장'));
  expect(await screen.findByRole('alert')).toHaveTextContent('다른 가족이 소원을 먼저 고쳤어요. 지금 소원을 확인해 주세요.');
  expect(await screen.findByText('놀이공원')).toBeTruthy();
  expect(screen.getByText('37 / 200')).toBeTruthy();
  expect(screen.queryByLabelText('소원')).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
  expect(getFamilyWish).toHaveBeenCalledTimes(2);

  // Changed again it starts from the wish as it is now, as a new request for its new version.
  await fireEvent.press(button('소원 고치기'));
  expect(field().props.value).toBe('놀이공원');
  expect(hearts('200개', true)).toBeTruthy();
  await fireEvent.changeText(field(), '놀이공원 가기');
  await fireEvent.press(button('고친 소원 저장'));
  expect(await screen.findByRole('status')).toHaveTextContent('소원을 고쳤어요: 놀이공원 가기');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(jest.mocked(changeFamilyWish).mock.calls).toEqual([
    [{ householdId: 'home', wishId: 'w1', expectedVersion: 3, title: '피자 파티', heartsNeeded: 100 }, 'request-1'],
    [{ householdId: 'home', wishId: 'w1', expectedVersion: 4, title: '놀이공원 가기', heartsNeeded: 200 }, 'request-2'],
  ]);
  expect(await screen.findByText('놀이공원 가기')).toBeTruthy();
});

test('each command the wish no longer allows is explained and followed by the board as it is', async () => {
  // A wish was written down meanwhile.
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(null)).mockResolvedValueOnce(board(wish({ title: '캠핑' })));
  jest.mocked(makeFamilyWish).mockRejectedValueOnce({ code: 'PT409', message: 'WISH_EXISTS' });
  const first = await show(<WishView householdId="home" />);
  await fireEvent.changeText(await screen.findByLabelText('소원'), '치킨 파티');
  await fireEvent.press(button('소원 정하기'));
  expect(await screen.findByRole('alert')).toHaveTextContent('가족이 이미 소원을 정했어요. 지금 소원을 확인해 주세요.');
  expect(await screen.findByText('캠핑')).toBeTruthy();
  expect(header('가족 소원 정하기')).toBeNull();
  expect(getFamilyWish).toHaveBeenCalledTimes(2);
  await first.unmount();

  // A heart was given back meanwhile.
  jest.mocked(getFamilyWish).mockReset().mockResolvedValueOnce(board(wish({ hearts: 100 }))).mockResolvedValueOnce(board(wish({ hearts: 99 })));
  jest.mocked(grantFamilyWish).mockRejectedValueOnce({ code: 'PT409', message: 'NOT_REACHED' });
  const second = await show(<WishView householdId="home" />);
  await fireEvent.press(await screen.findByRole('button', { name: '소원을 이뤘어요' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('하트가 아직 모자라요. 하트를 다 모으면 소원을 이룰 수 있어요.');
  expect(await screen.findByText('99 / 100')).toBeTruthy();
  noButton('소원을 이뤘어요');
  expect(getFamilyWish).toHaveBeenCalledTimes(2);
  await second.unmount();

  // It came true or was taken away meanwhile.
  jest.mocked(getFamilyWish).mockReset().mockResolvedValueOnce(board(wish())).mockResolvedValueOnce(board(null, [came('w1', '치킨 파티', 100)]));
  jest.mocked(removeFamilyWish).mockRejectedValueOnce({ code: 'PT404', message: 'NOT_FOUND' });
  await show(<WishView householdId="home" />);
  await fireEvent.press(await screen.findByRole('button', { name: '소원 지우기' }));
  await fireEvent.press(button('지우기 확정'));
  expect(await screen.findByRole('alert')).toHaveTextContent('소원을 찾을 수 없어요. 이미 이뤘거나 지워졌어요.');
  expect(await screen.findByRole('header', { name: '가족 소원 정하기' })).toBeTruthy();
  expect(cameTrue()).toEqual(['치킨 파티, 하트 100개 · 오늘 이룸']);
  expect(getFamilyWish).toHaveBeenCalledTimes(2);
});

test('a command that could not be sent stays as it was typed and is sent again as the same request; changed, it is another request', async () => {
  const offline = new TypeError('Network request failed');
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(null)).mockResolvedValue(board(wish({ hearts_needed: 50, hearts: 0, created_by: 'me-account' })));
  jest.mocked(makeFamilyWish).mockRejectedValueOnce(offline).mockRejectedValueOnce(offline).mockRejectedValueOnce(offline)
    .mockResolvedValueOnce(receipt({ hearts_needed: 50, version: 1 }));
  await show(<WishView householdId="home" />);
  await fireEvent.changeText(await screen.findByLabelText('소원'), '치킨 파티');
  await fireEvent.press(button('소원 정하기'));
  expect(await screen.findByRole('alert')).toHaveTextContent('네트워크를 확인하고 다시 시도해 주세요.');
  // Nothing changed for the household: the form is as it was typed and the board is not read again.
  expect(field().props.value).toBe('치킨 파티');
  expect(getFamilyWish).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '소원 정하기', disabled: false })).toBeTruthy();

  await fireEvent.press(button('소원 정하기'));
  await waitFor(() => expect(makeFamilyWish).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole('alert')).toBeTruthy();
  await fireEvent.press(hearts('50개'));
  await fireEvent.press(button('소원 정하기'));
  await waitFor(() => expect(makeFamilyWish).toHaveBeenCalledTimes(3));
  expect(await screen.findByRole('alert')).toBeTruthy();
  await fireEvent.press(button('소원 정하기'));
  expect(await screen.findByRole('status')).toHaveTextContent('소원을 정했어요: 치킨 파티');
  expect(screen.queryByRole('alert')).toBeNull();
  const full = { householdId: 'home', title: '치킨 파티', heartsNeeded: 100 };
  expect(jest.mocked(makeFamilyWish).mock.calls).toEqual([
    [full, 'request-1'], [full, 'request-1'], [{ ...full, heartsNeeded: 50 }, 'request-2'], [{ ...full, heartsNeeded: 50 }, 'request-2']]);
  expect(await screen.findByText('0 / 50')).toBeTruthy();
  expect(getFamilyWish).toHaveBeenCalledTimes(2);

  // Done: the next command is a new request.
  const again = deferred<void>();
  jest.mocked(removeFamilyWish).mockRejectedValueOnce(offline).mockReturnValueOnce(again.promise);
  await fireEvent.press(button('소원 지우기'));
  expect(screen.getByRole('status')).toHaveTextContent('소원을 정했어요: 치킨 파티');
  await fireEvent.press(button('지우기 확정'));
  expect(await screen.findByRole('alert')).toHaveTextContent('네트워크를 확인하고 다시 시도해 주세요.');
  expect(screen.queryByRole('status')).toBeNull();
  // The question stays open to be confirmed again; while it is on its way the old answer is not left standing.
  await fireEvent.press(button('지우기 확정'));
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => { again.resolve(); });
  expect(await screen.findByRole('status')).toHaveTextContent('소원을 지웠어요: 치킨 파티');
  expect(jest.mocked(removeFamilyWish).mock.calls.map(([, requestId]) => requestId)).toEqual(['request-3', 'request-3']);
  // The board read after it says what the one before it said (here the very same answer): it is still the new board,
  // so the screen does not go on waiting for it.
  expect(await screen.findByRole('button', { name: '소원 고치기', disabled: false })).toBeTruthy();
  expect(getFamilyWish).toHaveBeenCalledTimes(3);
});

test('a wish written down again as it was is a new request once the first was answered', async () => {
  // Someone took the first one away before the board was read again.
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(null)).mockResolvedValueOnce(board(null))
    .mockResolvedValue(board(wish({ id: 'w2', hearts: 0, created_by: 'me-account', version: 1 })));
  jest.mocked(makeFamilyWish).mockResolvedValue(receipt({ version: 1 }));
  await show(<WishView householdId="home" />);
  await fireEvent.changeText(await screen.findByLabelText('소원'), '치킨 파티');
  await fireEvent.press(button('소원 정하기'));
  expect(await screen.findByRole('status')).toHaveTextContent('소원을 정했어요: 치킨 파티');
  expect(await screen.findByRole('button', { name: '소원 정하기', disabled: false })).toBeTruthy();
  expect(getFamilyWish).toHaveBeenCalledTimes(2);
  expect(field().props.value).toBe('치킨 파티');
  await fireEvent.press(button('소원 정하기'));
  expect(await screen.findByRole('header', { name: '지금 소원' })).toBeTruthy();
  const input = { householdId: 'home', title: '치킨 파티', heartsNeeded: 100 };
  expect(jest.mocked(makeFamilyWish).mock.calls).toEqual([[input, 'request-1'], [input, 'request-2']]);
});

test('while the board loads the screen says so; when it cannot be read it says why and reads again on request', async () => {
  const first = deferred<WishBoard>();
  jest.mocked(getFamilyWish).mockReturnValueOnce(first.promise);
  await show(<WishView householdId="home" />);
  expect(screen.getByText('가족 소원을 불러오고 있어요.')).toBeTruthy();
  expect(screen.queryByRole('header')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  await act(async () => { first.reject({ code: 'PGRST202', message: 'Could not find the function public.get_family_wish' }); });
  expect(await screen.findByRole('alert')).toHaveTextContent('서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.');
  expect(screen.queryByText('가족 소원을 불러오고 있어요.')).toBeNull();
  expect(screen.queryByRole('header')).toBeNull();

  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(null));
  await fireEvent.press(button('가족 소원 다시 불러오기'));
  expect(await screen.findByRole('header', { name: '가족 소원 정하기' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  noButton('가족 소원 다시 불러오기');
  expect(getFamilyWish).toHaveBeenCalledTimes(2);
});

test('a command that went through is still said when the board cannot be read after it', async () => {
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(wish())).mockRejectedValueOnce(new TypeError('Network request failed')).mockResolvedValueOnce(board(null));
  jest.mocked(removeFamilyWish).mockResolvedValue();
  await show(<WishView householdId="home" />);
  await fireEvent.press(await screen.findByRole('button', { name: '소원 지우기' }));
  await fireEvent.press(button('지우기 확정'));
  expect(await screen.findByRole('alert')).toHaveTextContent('네트워크를 확인하고 다시 시도해 주세요.');
  expect(screen.getByRole('status')).toHaveTextContent('소원을 지웠어요: 치킨 파티');
  expect(header('지금 소원')).toBeNull();
  await fireEvent.press(button('가족 소원 다시 불러오기'));
  expect(await screen.findByRole('header', { name: '가족 소원 정하기' })).toBeTruthy();
  expect(screen.getByRole('status')).toHaveTextContent('소원을 지웠어요: 치킨 파티');
  expect(screen.getByRole('button', { name: '소원 정하기', disabled: false })).toBeTruthy();
});

test('shown again the screen reads the board again and what a command answered is gone; a form or a question opened for the wish follows the wish', async () => {
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(wish()))
    .mockResolvedValueOnce(board(wish({ title: '피자 파티', hearts_needed: 120, version: 4 })))
    .mockResolvedValueOnce(board(wish({ id: 'w2', title: '캠핑', version: 1 })))
    .mockResolvedValue(board(wish({ id: 'w2', title: '캠핑 가기', version: 2 })));
  jest.mocked(changeFamilyWish).mockResolvedValue(receipt({ id: 'w2', title: '캠핑 가기', version: 2 }));
  const view = await show(<WishView householdId="home" />);
  await fireEvent.press(await screen.findByRole('button', { name: '소원 고치기' }));
  await fireEvent.changeText(field(), '치킨 파티 두 번');

  // Someone changed the wish meanwhile: the form starts again from what it says now, with its own number of hearts to choose.
  await view.rerender(wrap(<WishView householdId="home" refreshSignal={1} />));
  await waitFor(() => expect(field().props.value).toBe('피자 파티'));
  expect(getFamilyWish).toHaveBeenCalledTimes(2);
  expect(hearts('120개', true)).toBeTruthy();
  expect(within(screen.getByLabelText('필요한 하트')).getAllByRole('radio').map((radio) => radio.props.accessibilityLabel))
    .toEqual(['30개', '50개', '100개', '120개', '200개', '300개']);
  expect(screen.getByText('하루에 하트 10개까지 모여서, 120개는 빨라도 12일이 걸려요.')).toBeTruthy();
  await fireEvent.press(button('고치기 취소'));
  await fireEvent.press(button('소원 지우기'));
  expect(screen.getByText(/^'피자 파티' 소원을 지울까요\?/)).toBeTruthy();

  // Another wish took its place: the question about the old one is not asked of the new one.
  await view.rerender(wrap(<WishView householdId="home" refreshSignal={2} />));
  expect(await screen.findByText('캠핑')).toBeTruthy();
  expect(screen.queryByText(/소원을 지울까요/)).toBeNull();
  expect(button('소원 지우기')).toBeTruthy();

  await fireEvent.press(button('소원 고치기'));
  await fireEvent.changeText(field(), '캠핑 가기');
  await fireEvent.press(button('고친 소원 저장'));
  expect(await screen.findByRole('status')).toHaveTextContent('소원을 고쳤어요: 캠핑 가기');
  expect(await screen.findByText('캠핑 가기')).toBeTruthy();
  expect(getFamilyWish).toHaveBeenCalledTimes(4);
  // What the command answered is for this visit only.
  await view.rerender(wrap(<WishView householdId="home" refreshSignal={3} />));
  await waitFor(() => expect(getFamilyWish).toHaveBeenCalledTimes(5));
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText('캠핑 가기')).toBeTruthy();
});

test('a writer who left is not named; without the day limit no number of days is promised; twenty wishes that came true say they are the latest', async () => {
  const twenty = Array.from({ length: 20 }, (_, index) => came(`g${index}`, `소원 ${index + 1}`, 30, index * 24));
  jest.mocked(getFamilyWish).mockResolvedValueOnce(board(wish({ created_by: null }), twenty.slice(0, 19), 0)).mockResolvedValueOnce(board(null, twenty, 0));
  const view = await show(<WishView householdId="home" />);
  // Nothing stands where the writer was, not even a blank before the sentence.
  expect((await screen.findByText('어제부터 모은 하트를 세요.')).props.children).toBe('어제부터 모은 하트를 세요.');
  expect(screen.queryByText(/적은 소원이에요/)).toBeNull();
  expect(cameTrue()).toHaveLength(19);
  expect(screen.queryByText(/최근에 이룬 소원/)).toBeNull();
  await fireEvent.press(button('소원 고치기'));
  expect(screen.queryByText(/빨라도/)).toBeNull();

  await view.rerender(wrap(<WishView householdId="home" refreshSignal={1} />));
  expect(await screen.findByText('최근에 이룬 소원 20개를 보여요.')).toBeTruthy();
  expect(cameTrue()).toHaveLength(20);
  expect(cameTrue()[0]).toBe('소원 1, 하트 30개 · 오늘 이룸');
  expect(header('가족 소원 정하기')).toBeTruthy();
  expect(screen.queryByText(/빨라도/)).toBeNull();
});

test('a wish too long to keep is said beside the field and not sent', async () => {
  jest.mocked(getFamilyWish).mockResolvedValue(board(null));
  await show(<WishView householdId="home" />);
  await fireEvent.changeText(await screen.findByLabelText('소원'), '가'.repeat(41));
  await fireEvent.press(button('소원 정하기'));
  expect(screen.getByRole('alert')).toHaveTextContent('소원은 40자까지 적을 수 있어요.');
  await fireEvent.changeText(field(), '치킨\n파티');
  expect(screen.queryByRole('alert')).toBeNull();
  await fireEvent.press(button('소원 정하기'));
  expect(screen.getByRole('alert')).toHaveTextContent('소원은 한 줄로 적어 주세요.');
  expect(makeFamilyWish).not.toHaveBeenCalled();
});
