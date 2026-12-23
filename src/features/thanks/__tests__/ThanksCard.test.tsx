import type { ReactElement } from 'react';
import { AppState, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThanksCard } from '../ThanksCard';
import { createThanksRequestId, listThankableTasks, sendTaskThanks, type ThankableTask, type ThanksReceipt } from '../thanks';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
const mockNames = new Map([['dad-account', '아빠'], ['kid-account', '딸']]);
jest.mock('@/features/household/MemberNames', () => ({
  ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: () => mockNames,
}));
jest.mock('../thanks', () => ({
  ...jest.requireActual('../thanks'), listThankableTasks: jest.fn(), sendTaskThanks: jest.fn(), createThanksRequestId: jest.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}
// Finished now (today in the household) or a day ago (yesterday there).
const finished = (id: string, title: string, by: string, hoursAgo = 0): ThankableTask => ({
  occurrence_id: id, title, completed_by: by, completed_at: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
});
const dishes = finished('o1', '설거지', 'dad-account');
const trash = finished('o2', '분리수거', 'kid-account', 24);
const vacuum = finished('o3', '청소기 돌리기', 'dad-account', 24);
const receipt = (occurrence: string, to: string, sent = true): ThanksReceipt => ({ household_id: 'home', occurrence_id: occurrence, recipient_id: to, sent });
const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const show = (element: ReactElement) => render(wrap(element));
const card = () => screen.queryByRole('header', { name: '가족이 끝낸 일' });
const dishesRow = () => screen.queryByRole('button', { name: '설거지, 아빠 · 오늘 완료' });
const trashRow = () => screen.queryByRole('button', { name: '분리수거, 딸 · 어제 완료' });
const thankDad = () => screen.getByRole('button', { name: '아빠님에게 고마워요 보내기: 설거지' });
const thankKid = () => screen.getByRole('button', { name: '딸님에게 고마워요 보내기: 분리수거' });
const sentRequests = () => jest.mocked(sendTaskThanks).mock.calls.map(([input, requestId]) => [input.householdId, input.occurrenceId, requestId]);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let made = 0;
  jest.mocked(createThanksRequestId).mockImplementation(() => `request-${++made}`);
});
afterEach(() => { jest.restoreAllMocks(); });

test('HOM-001 고마워요: what others finished with who and when; one tap thanks, the row leaves at once and the answer names who was thanked', async () => {
  const next = deferred<ThankableTask[]>();
  jest.mocked(listThankableTasks).mockResolvedValueOnce([dishes, trash]).mockReturnValueOnce(next.promise);
  jest.mocked(sendTaskThanks).mockResolvedValue(receipt('o1', 'dad-account'));
  const onOpen = jest.fn();
  await show(<ThanksCard householdId="home" onOpen={onOpen} />);
  expect(await screen.findByRole('header', { name: '가족이 끝낸 일' })).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  expect(listThankableTasks).toHaveBeenCalledWith('home');
  expect(dishesRow()).toBeTruthy();
  expect(trashRow()).toBeTruthy();
  // Each row shows the face of the one who finished it, as decoration beside the name.
  expect(screen.getAllByTestId('assignee-faces', { includeHiddenElements: true })).toHaveLength(2);
  // Each thanks button keeps its word, under its picture: the narrow chip leaves the row beside it room for its words.
  const words = screen.getAllByText('고마워요');
  expect(words).toHaveLength(2);
  for (const word of words) expect(StyleSheet.flatten(word.parent?.props.style).flexDirection).toBeUndefined();

  // The row opens the task; only the chip thanks.
  await fireEvent.press(trashRow()!);
  expect(onOpen).toHaveBeenCalledWith('o2');
  expect(sendTaskThanks).not.toHaveBeenCalled();

  await fireEvent.press(thankDad());
  expect(await screen.findByText('아빠님에게 고마워요를 보냈어요. (설거지)')).toBeTruthy();
  expect(sentRequests()).toEqual([['home', 'o1', 'request-1']]);
  expect(onOpen).toHaveBeenCalledTimes(1);
  // The thanked row is gone before the list is read again; the other one stays.
  expect(listThankableTasks).toHaveBeenCalledTimes(2);
  expect(dishesRow()).toBeNull();
  expect(trashRow()).toBeTruthy();
  // The next finished task takes its place, and the answer stays.
  await act(async () => { next.resolve([trash, vacuum]); });
  expect(await screen.findByRole('button', { name: '청소기 돌리기, 아빠 · 어제 완료' })).toBeTruthy();
  expect(screen.getByText('아빠님에게 고마워요를 보냈어요. (설거지)')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('the card is not there while it loads, when it cannot be read and when there is nothing to thank for', async () => {
  const first = deferred<ThankableTask[]>();
  jest.mocked(listThankableTasks).mockReturnValueOnce(first.promise);
  const view = await show(<ThanksCard householdId="home" onOpen={jest.fn()} />);
  expect(card()).toBeNull();
  await act(async () => { first.resolve([]); });
  expect(card()).toBeNull();

  // The server does not have the feature yet: nothing is shown, not even an error.
  jest.mocked(listThankableTasks).mockRejectedValueOnce({ code: 'PGRST202', message: 'Could not find the function public.list_thankable_tasks' });
  await view.rerender(wrap(<ThanksCard householdId="home" refreshSignal={1} onOpen={jest.fn()} />));
  await waitFor(() => expect(listThankableTasks).toHaveBeenCalledTimes(2));
  await act(async () => {});
  expect(card()).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();

  // The next time the home is shown it is read again, and is there once there is something.
  jest.mocked(listThankableTasks).mockResolvedValueOnce([dishes]);
  await view.rerender(wrap(<ThanksCard householdId="home" refreshSignal={2} onOpen={jest.fn()} />));
  expect(await screen.findByRole('header', { name: '가족이 끝낸 일' })).toBeTruthy();
  expect(dishesRow()).toBeTruthy();
  expect(listThankableTasks).toHaveBeenCalledTimes(3);
});

test('a refusal is said in the card and the list is read again; a retried tap keeps its request and the next thanks gets a new one', async () => {
  jest.mocked(listThankableTasks).mockResolvedValue([dishes, trash]);
  jest.mocked(sendTaskThanks).mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce(receipt('o1', 'dad-account')).mockResolvedValueOnce(receipt('o2', 'kid-account'));
  await show(<ThanksCard householdId="home" onOpen={jest.fn()} />);
  await screen.findByRole('header', { name: '가족이 끝낸 일' });
  await fireEvent.press(thankDad());
  expect(await screen.findByRole('alert')).toHaveTextContent('네트워크를 확인하고 다시 시도해 주세요.');
  expect(dishesRow()).toBeTruthy();
  await waitFor(() => expect(listThankableTasks).toHaveBeenCalledTimes(2));

  await fireEvent.press(thankDad());
  expect(await screen.findByText('아빠님에게 고마워요를 보냈어요. (설거지)')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  await fireEvent.press(thankKid());
  expect(await screen.findByText('딸님에게 고마워요를 보냈어요. (분리수거)')).toBeTruthy();
  expect(screen.queryByText('아빠님에게 고마워요를 보냈어요. (설거지)')).toBeNull();
  expect(sentRequests()).toEqual([['home', 'o1', 'request-1'], ['home', 'o1', 'request-1'], ['home', 'o2', 'request-2']]);
  // Both are thanked: a list that still names them (read before the thanks landed) does not bring them back.
  await waitFor(() => expect(listThankableTasks).toHaveBeenCalledTimes(4));
  expect([dishesRow(), trashRow()]).toEqual([null, null]);
  expect(card()).toBeTruthy();
});

test('a task that changed under the tap: the refusal is said, and the list as it is now takes the row away', async () => {
  jest.mocked(listThankableTasks).mockResolvedValueOnce([dishes, trash]).mockResolvedValueOnce([trash]);
  jest.mocked(sendTaskThanks).mockRejectedValueOnce({ code: 'PT409', message: 'NOT_DONE' });
  await show(<ThanksCard householdId="home" onOpen={jest.fn()} />);
  await screen.findByRole('header', { name: '가족이 끝낸 일' });
  await fireEvent.press(thankDad());
  expect(await screen.findByRole('alert')).toHaveTextContent('완료가 취소된 할 일이에요. 다시 끝나면 고마워요를 보낼 수 있어요.');
  await waitFor(() => expect(dishesRow()).toBeNull());
  expect(trashRow()).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();

  // With nothing left to list, the card stays for what it has to say.
  jest.mocked(listThankableTasks).mockResolvedValueOnce([]);
  jest.mocked(sendTaskThanks).mockRejectedValueOnce({ code: 'PT409', message: 'DOER_GONE' });
  await fireEvent.press(thankKid());
  expect(await screen.findByRole('alert')).toHaveTextContent('이 일을 끝낸 가족이 지금 가족 공간에 없어서 고마워요를 보낼 수 없어요.');
  await waitFor(() => expect(trashRow()).toBeNull());
  expect(card()).toBeTruthy();
});

test('the thanks goes to whoever finished it by then, and one sent before is said to be so', async () => {
  jest.mocked(listThankableTasks).mockResolvedValueOnce([dishes, trash]).mockResolvedValueOnce([trash]).mockResolvedValue([]);
  // Finished again by the daughter since the list was read: she is the one thanked.
  jest.mocked(sendTaskThanks).mockResolvedValueOnce(receipt('o1', 'kid-account')).mockResolvedValueOnce(receipt('o2', 'kid-account', false));
  await show(<ThanksCard householdId="home" onOpen={jest.fn()} />);
  await screen.findByRole('header', { name: '가족이 끝낸 일' });
  await fireEvent.press(thankDad());
  expect(await screen.findByText('딸님에게 고마워요를 보냈어요. (설거지)')).toBeTruthy();
  await fireEvent.press(thankKid());
  expect(await screen.findByText('딸님에게 이미 고마워요를 보낸 일이에요. (분리수거)')).toBeTruthy();
  expect(sentRequests().map(([, , requestId]) => requestId)).toEqual(['request-1', 'request-2']);
});

test('one thanks at a time: the chips wait while one is sent, and a second tap sends nothing', async () => {
  const sending = deferred<ThanksReceipt>();
  jest.mocked(listThankableTasks).mockResolvedValue([dishes, trash]);
  jest.mocked(sendTaskThanks).mockReturnValueOnce(sending.promise);
  await show(<ThanksCard householdId="home" onOpen={jest.fn()} />);
  await screen.findByRole('header', { name: '가족이 끝낸 일' });
  await fireEvent.press(thankDad());
  await waitFor(() => expect(thankKid().props.accessibilityState).toMatchObject({ disabled: true }));
  expect(thankDad().props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.press(thankKid());
  await fireEvent.press(thankDad());
  expect(sendTaskThanks).toHaveBeenCalledTimes(1);
  // The rows still open their tasks meanwhile.
  expect(trashRow()!.props.accessibilityState).toMatchObject({ disabled: false });
  await act(async () => { sending.resolve(receipt('o1', 'dad-account')); });
  expect(await screen.findByRole('status')).toHaveTextContent('아빠님에게 고마워요를 보냈어요. (설거지)');
  expect(thankKid().props.accessibilityState).toMatchObject({ disabled: false });

  // The answer to the first thanks leaves as the next one is sent: it is no longer the latest word.
  const next = deferred<ThanksReceipt>();
  jest.mocked(sendTaskThanks).mockReturnValueOnce(next.promise);
  await fireEvent.press(thankKid());
  await waitFor(() => expect(thankKid().props.accessibilityState).toMatchObject({ disabled: true }));
  expect(screen.queryByRole('status')).toBeNull();
  await act(async () => { next.resolve(receipt('o2', 'kid-account')); });
  expect(await screen.findByRole('status')).toHaveTextContent('딸님에게 고마워요를 보냈어요. (분리수거)');
});

test('what a tap answered belongs to that visit: it is gone when the home is shown again', async () => {
  jest.mocked(listThankableTasks).mockResolvedValueOnce([dishes]).mockResolvedValue([]);
  jest.mocked(sendTaskThanks).mockResolvedValue(receipt('o1', 'dad-account'));
  const view = await show(<ThanksCard householdId="home" refreshSignal={3} onOpen={jest.fn()} />);
  await fireEvent.press(await screen.findByRole('button', { name: '아빠님에게 고마워요 보내기: 설거지' }));
  expect(await screen.findByText('아빠님에게 고마워요를 보냈어요. (설거지)')).toBeTruthy();
  expect(card()).toBeTruthy();
  await view.rerender(wrap(<ThanksCard householdId="home" refreshSignal={4} onOpen={jest.fn()} />));
  await waitFor(() => expect(card()).toBeNull());
  expect(screen.queryByText('아빠님에게 고마워요를 보냈어요. (설거지)')).toBeNull();
});

test('a task finished again by someone else is offered again, for them', async () => {
  const again = { ...dishes, completed_by: 'kid-account' };
  jest.mocked(listThankableTasks).mockResolvedValueOnce([dishes]).mockResolvedValue([again]);
  jest.mocked(sendTaskThanks).mockResolvedValue(receipt('o1', 'dad-account'));
  await show(<ThanksCard householdId="home" onOpen={jest.fn()} />);
  await fireEvent.press(await screen.findByRole('button', { name: '아빠님에게 고마워요 보내기: 설거지' }));
  expect(await screen.findByRole('button', { name: '설거지, 딸 · 오늘 완료' })).toBeTruthy();
  expect(dishesRow()).toBeNull();
  // It is a new thanks, so a new request: with the first one's id the server would only repeat its first answer.
  jest.mocked(sendTaskThanks).mockResolvedValue(receipt('o1', 'kid-account'));
  await fireEvent.press(screen.getByRole('button', { name: '딸님에게 고마워요 보내기: 설거지' }));
  expect(await screen.findByText('딸님에게 고마워요를 보냈어요. (설거지)')).toBeTruthy();
  expect(sentRequests()).toEqual([['home', 'o1', 'request-1'], ['home', 'o1', 'request-2']]);
  await waitFor(() => expect(screen.queryByRole('button', { name: '설거지, 딸 · 오늘 완료' })).toBeNull());
});
