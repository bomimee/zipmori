import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TaskThanksCard } from '../TaskThanksCard';
import { createThanksRequestId, listTaskThanks, sendTaskThanks, type TaskThanks, type ThanksReceipt } from '../thanks';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me-account' } }, loading: false }) }));
const mockNames = new Map([['dad-account', '아빠'], ['mom-account', '엄마'], ['kid-account', '딸']]);
// The active members, as the household provider reads them; empty until they arrive.
const mockMembers: { ids: string[] } = { ids: [] };
jest.mock('@/features/household/MemberNames', () => ({
  ...jest.requireActual('@/features/household/MemberNames'), useMemberNames: () => mockNames, useMemberIds: () => mockMembers.ids,
}));
jest.mock('../thanks', () => ({
  ...jest.requireActual('../thanks'), listTaskThanks: jest.fn(), sendTaskThanks: jest.fn(), createThanksRequestId: jest.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}
const from = (sender: string, at = '2026-12-23T04:00:00Z'): TaskThanks => ({ sender_id: sender, created_at: at });
const receipt = (to: string, sent = true): ThanksReceipt => ({ household_id: 'home', occurrence_id: 'occ', recipient_id: to, sent });
const wrap = (element: ReactElement) => <SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>;
const cardFor = (doerId: string | null, onStale = jest.fn(), refreshSignal = 0) =>
  wrap(<TaskThanksCard householdId="home" occurrenceId="occ" doerId={doerId} refreshSignal={refreshSignal} onStale={onStale} />);
const header = () => screen.queryByRole('header', { name: '고마워요' });
const thankDad = () => screen.queryByRole('button', { name: '아빠님에게 고마워요 보내기' });

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let made = 0;
  jest.mocked(createThanksRequestId).mockImplementation(() => `request-${++made}`);
  mockMembers.ids = ['me-account', 'dad-account', 'mom-account', 'kid-account'];
});
afterEach(() => { jest.restoreAllMocks(); });

test('TSK-003 고마워요: who thanked the one who finished it, and my thanks in one tap; then my name joins and the button leaves', async () => {
  const reread = deferred<TaskThanks[]>();
  jest.mocked(listTaskThanks).mockResolvedValueOnce([from('mom-account')]).mockReturnValueOnce(reread.promise);
  jest.mocked(sendTaskThanks).mockResolvedValue(receipt('dad-account'));
  const onStale = jest.fn();
  await render(cardFor('dad-account', onStale));
  expect(await screen.findByRole('header', { name: '고마워요' })).toBeTruthy();
  expect(listTaskThanks).toHaveBeenCalledWith('home', 'occ');
  expect(screen.getByText('고마워요를 보낸 가족: 엄마')).toBeTruthy();
  expect(screen.getByText('💛 고마워요 보내기')).toBeTruthy();

  expect(screen.queryByRole('status')).toBeNull();
  await fireEvent.press(thankDad()!);
  expect(await screen.findByRole('status')).toHaveTextContent('아빠님에게 고마워요를 보냈어요.');
  expect(sendTaskThanks).toHaveBeenCalledWith({ householdId: 'home', occurrenceId: 'occ' }, 'request-1');
  // The button is gone before the thanks are read again.
  expect(listTaskThanks).toHaveBeenCalledTimes(2);
  expect(thankDad()).toBeNull();
  await act(async () => { reread.resolve([from('mom-account'), from('me-account', '2026-12-23T05:00:00Z')]); });
  expect(await screen.findByText('고마워요를 보낸 가족: 나, 엄마')).toBeTruthy();
  expect(thankDad()).toBeNull();
  expect(screen.getByText('아빠님에게 고마워요를 보냈어요.')).toBeTruthy();
  expect(onStale).not.toHaveBeenCalled();
  expect(sendTaskThanks).toHaveBeenCalledTimes(1);
});

test('my own finished task shows who thanked me and nothing to send; with no thanks there is no card', async () => {
  jest.mocked(listTaskThanks).mockResolvedValueOnce([from('mom-account'), from('kid-account')]);
  const view = await render(cardFor('me-account'));
  expect(await screen.findByText('고마워요를 보낸 가족: 엄마, 딸')).toBeTruthy();
  expect(screen.queryByText('💛 고마워요 보내기')).toBeNull();
  jest.mocked(listTaskThanks).mockResolvedValueOnce([]);
  await view.rerender(cardFor('me-account', jest.fn(), 1));
  await waitFor(() => expect(header()).toBeNull());
  expect(listTaskThanks).toHaveBeenCalledTimes(2);
});

test('I already thanked them (on another device): no button, my name first', async () => {
  jest.mocked(listTaskThanks).mockResolvedValue([from('mom-account'), from('me-account')]);
  await render(cardFor('dad-account'));
  expect(await screen.findByText('고마워요를 보낸 가족: 나, 엄마')).toBeTruthy();
  expect(thankDad()).toBeNull();
});

test('nothing is shown while the thanks load or cannot be read', async () => {
  const first = deferred<TaskThanks[]>();
  jest.mocked(listTaskThanks).mockReturnValueOnce(first.promise);
  const view = await render(cardFor('dad-account'));
  expect(header()).toBeNull();
  // The server does not have the feature yet.
  await act(async () => { first.reject({ code: 'PGRST202', message: 'Could not find the function public.list_task_thanks' }); });
  expect(header()).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  // Read again with the detail (focus), it is there once it can be read.
  jest.mocked(listTaskThanks).mockResolvedValueOnce([]);
  await view.rerender(cardFor('dad-account', jest.fn(), 1));
  expect(await screen.findByRole('button', { name: '아빠님에게 고마워요 보내기' })).toBeTruthy();
});

test('a doer who left the household or whose account is gone is not offered; until the members are read the server decides', async () => {
  jest.mocked(listTaskThanks).mockResolvedValue([]);
  const view = await render(cardFor('gone-account'));
  await waitFor(() => expect(listTaskThanks).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(header()).toBeNull();
  await view.rerender(cardFor(null, jest.fn(), 1));
  await waitFor(() => expect(listTaskThanks).toHaveBeenCalledTimes(2));
  await act(async () => {});
  expect(header()).toBeNull();
  // Thanks they got before they left are still shown.
  jest.mocked(listTaskThanks).mockResolvedValue([from('mom-account')]);
  await view.rerender(cardFor('gone-account', jest.fn(), 2));
  expect(await screen.findByText('고마워요를 보낸 가족: 엄마')).toBeTruthy();
  expect(screen.queryByText('💛 고마워요 보내기')).toBeNull();

  mockMembers.ids = [];
  await view.rerender(cardFor('gone-account', jest.fn(), 3));
  expect(await screen.findByText('💛 고마워요 보내기')).toBeTruthy();
  // An account that is gone has nobody to thank, whether the members are read or not.
  await view.rerender(cardFor(null, jest.fn(), 4));
  await waitFor(() => expect(screen.queryByText('💛 고마워요 보내기')).toBeNull());
  expect(screen.getByText('고마워요를 보낸 가족: 엄마')).toBeTruthy();
});

test('a refusal that means the task changed goes to the detail; any other stays here and the retry keeps its request', async () => {
  jest.mocked(listTaskThanks).mockResolvedValue([]);
  jest.mocked(sendTaskThanks).mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockRejectedValueOnce({ code: 'PT409', message: 'NOT_DONE' }).mockRejectedValueOnce({ code: 'PT404', message: 'NOT_FOUND' })
    .mockRejectedValueOnce({ code: '42501', message: 'FORBIDDEN' });
  const onStale = jest.fn();
  const view = await render(cardFor('dad-account', onStale));
  await fireEvent.press(await screen.findByRole('button', { name: '아빠님에게 고마워요 보내기' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('네트워크를 확인하고 다시 시도해 주세요.');
  expect(onStale).not.toHaveBeenCalled();
  expect(thankDad()).toBeTruthy();

  await fireEvent.press(thankDad()!);
  await waitFor(() => expect(onStale).toHaveBeenCalledWith('완료가 취소된 할 일이에요. 다시 끝나면 고마워요를 보낼 수 있어요.'));
  // The earlier message is cleared; the detail says the new one.
  expect(screen.queryByRole('alert')).toBeNull();
  await fireEvent.press(thankDad()!);
  await waitFor(() => expect(onStale).toHaveBeenLastCalledWith('할 일을 찾을 수 없어요. 삭제됐거나 더 이상 볼 수 없어요.'));
  await fireEvent.press(thankDad()!);
  expect(await screen.findByRole('alert')).toHaveTextContent('이 가족 공간에서 고마워요를 보낼 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  expect(onStale).toHaveBeenCalledTimes(2);
  // The same thanks every time: one request id, and nothing read again after a refusal.
  expect(jest.mocked(sendTaskThanks).mock.calls.map(([, requestId]) => requestId)).toEqual(['request-1', 'request-1', 'request-1', 'request-1']);
  expect(listTaskThanks).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('status')).toBeNull();

  // The thanks cannot be read any more: there is nothing to send, and what was refused is still said.
  jest.mocked(listTaskThanks).mockRejectedValue(new TypeError('Network request failed'));
  await view.rerender(cardFor('dad-account', onStale, 1));
  await waitFor(() => expect(thankDad()).toBeNull());
  expect(screen.getByRole('alert')).toHaveTextContent('이 가족 공간에서 고마워요를 보낼 권한이 없어요. 가족 정보를 새로 확인해 주세요.');
  expect(header()).toBeTruthy();
});

test('sending takes one tap: the button waits and says so', async () => {
  const sending = deferred<ThanksReceipt>();
  jest.mocked(listTaskThanks).mockResolvedValue([]);
  jest.mocked(sendTaskThanks).mockReturnValueOnce(sending.promise);
  await render(cardFor('dad-account'));
  await fireEvent.press(await screen.findByRole('button', { name: '아빠님에게 고마워요 보내기' }));
  expect(await screen.findByText('보내는 중…')).toBeTruthy();
  expect(thankDad()!.props.accessibilityState).toMatchObject({ disabled: true });
  await fireEvent.press(thankDad()!);
  expect(sendTaskThanks).toHaveBeenCalledTimes(1);
  await act(async () => { sending.resolve(receipt('dad-account', false)); });
  expect(await screen.findByText('아빠님에게 이미 고마워요를 보낸 일이에요.')).toBeTruthy();
  expect(thankDad()).toBeNull();
});

test('the thanks goes to whoever finished the task by then: the answer names them, and the list read again decides the button', async () => {
  jest.mocked(listTaskThanks).mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValue([from('me-account')]);
  // The daughter finished it again since this screen read the task.
  jest.mocked(sendTaskThanks).mockResolvedValue(receipt('kid-account'));
  const view = await render(cardFor('dad-account'));
  await fireEvent.press(await screen.findByRole('button', { name: '아빠님에게 고마워요 보내기' }));
  expect(await screen.findByText('딸님에게 고마워요를 보냈어요.')).toBeTruthy();
  // This copy still names the father, who was not thanked.
  await waitFor(() => expect(listTaskThanks).toHaveBeenCalledTimes(2));
  expect(thankDad()).toBeTruthy();
  // Pressed again it is a new request (the first was answered), and the server says she was thanked already.
  jest.mocked(sendTaskThanks).mockResolvedValue(receipt('kid-account', false));
  await fireEvent.press(thankDad()!);
  expect(await screen.findByText('딸님에게 이미 고마워요를 보낸 일이에요.')).toBeTruthy();
  expect(jest.mocked(sendTaskThanks).mock.calls.map(([, requestId]) => requestId)).toEqual(['request-1', 'request-2']);
  // The detail reads the task again: it is the daughter's now, and I have thanked her.
  await view.rerender(cardFor('kid-account', jest.fn(), 1));
  expect(await screen.findByText('고마워요를 보낸 가족: 나')).toBeTruthy();
  expect(screen.queryByText('💛 고마워요 보내기')).toBeNull();
});
