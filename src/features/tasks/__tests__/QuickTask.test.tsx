import type { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { householdToday } from '@/shared/dates';
import { QuickTask } from '../QuickTask';
import { createTask, createTaskRequestId } from '../tasks';

// Real Reusables components; only the Supabase API boundary is replaced.
jest.setTimeout(30_000);
jest.mock('../tasks', () => ({ ...jest.requireActual('../tasks'), createTask: jest.fn(), createTaskRequestId: jest.fn() }));

const today = householdToday();
const quick = () => screen.getByLabelText('오늘 내 집안일 빠르게 추가');
const quickAdd = () => screen.getByRole('button', { name: '오늘 내 집안일로 추가' });
const receipt = { household_id: 'home', task_id: 't-new', occurrence_id: 'o-new', version: 1 };
const requestIds = () => jest.mocked(createTask).mock.calls.map(([, requestId]) => requestId);
const failedText = '집안일 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.';
const show = (element: ReactElement) => render(<SafeAreaProvider initialMetrics={{
  frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, bottom: 0, left: 0, right: 0 },
}}>{element}</SafeAreaProvider>);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  let requests = 0;
  jest.mocked(createTaskRequestId).mockImplementation(() => `request-${++requests}`);
  jest.mocked(createTask).mockResolvedValue(receipt);
});
afterEach(() => { jest.restoreAllMocks(); });

test('S23-B a typed name is saved as my task for today, and the same name again is a new task', async () => {
  const onAdded = jest.fn();
  await show(<QuickTask householdId="home" me="me-account" onAdded={onAdded} />);
  expect(quickAdd()).toBeDisabled();
  await fireEvent.changeText(quick(), '  우유 사기 ');
  await fireEvent.press(quickAdd());
  expect(await screen.findByText('오늘 내 집안일에 추가했어요: 우유 사기')).toBeTruthy();
  // The form's defaults (TSK-002): today, me alone, normal priority, reminders on.
  expect(jest.mocked(createTask).mock.calls).toEqual([[{
    householdId: 'home', title: '우유 사기', description: '', priority: 'NORMAL', dueDate: today, dueTime: '', assignees: ['me-account'],
    item: null, notify: true, picture: null,
  }, 'request-1']]);
  expect(quick().props.value).toBe('');
  expect(onAdded).toHaveBeenCalledTimes(1);

  // Typing the next one clears what was said about the last; the done key adds as well.
  await fireEvent.changeText(quick(), '우유 사기');
  expect(screen.queryByText('오늘 내 집안일에 추가했어요: 우유 사기')).toBeNull();
  await fireEvent(quick(), 'submitEditing');
  expect(await screen.findByText('오늘 내 집안일에 추가했어요: 우유 사기')).toBeTruthy();
  expect(requestIds()).toEqual(['request-1', 'request-2']);
  expect(onAdded).toHaveBeenCalledTimes(2);
});

test('S23-B a failed quick add keeps the name and says why; trying again is the same request, a changed name a new one', async () => {
  jest.mocked(createTask).mockRejectedValueOnce(new Error('offline'));
  const onAdded = jest.fn();
  await show(<QuickTask householdId="home" me="me-account" onAdded={onAdded} />);
  await fireEvent.changeText(quick(), '우유 사기');
  await fireEvent.press(quickAdd());
  expect(await screen.findByText(failedText)).toBeTruthy();
  expect(quick().props.value).toBe('우유 사기');
  expect(screen.queryByText(/추가했어요/)).toBeNull();
  // Nothing was saved, so nothing reads again.
  expect(onAdded).not.toHaveBeenCalled();

  await fireEvent.press(quickAdd());
  expect(await screen.findByText('오늘 내 집안일에 추가했어요: 우유 사기')).toBeTruthy();
  expect(screen.queryByText(failedText)).toBeNull();
  expect(requestIds()).toEqual(['request-1', 'request-1']);
  expect(quick().props.value).toBe('');
  expect(onAdded).toHaveBeenCalledTimes(1);

  jest.mocked(createTask).mockRejectedValueOnce({ message: 'TypeError: Network request failed' });
  await fireEvent.changeText(quick(), '빵 사기');
  await fireEvent.press(quickAdd());
  expect(await screen.findByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeTruthy();
  await fireEvent.changeText(quick(), '빵 사기 2개');
  expect(screen.queryByText('네트워크를 확인하고 다시 시도해 주세요.')).toBeNull();
  await fireEvent.press(quickAdd());
  expect(await screen.findByText('오늘 내 집안일에 추가했어요: 빵 사기 2개')).toBeTruthy();
  expect(requestIds()).toEqual(['request-1', 'request-1', 'request-2', 'request-3']);
});

test('S23-B while a quick add is being saved a second press is ignored, and a name typed meanwhile stays', async () => {
  let finish: (saved: typeof receipt) => void = () => {};
  jest.mocked(createTask).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await show(<QuickTask householdId="home" me="me-account" onAdded={jest.fn()} />);
  await fireEvent.changeText(quick(), '우유 사기');
  await fireEvent.press(quickAdd());
  expect(quickAdd()).toBeDisabled();
  await fireEvent(quick(), 'submitEditing');
  expect(createTask).toHaveBeenCalledTimes(1);

  await fireEvent.changeText(quick(), '빵 사기');
  await act(async () => { finish(receipt); });
  expect(await screen.findByText('오늘 내 집안일에 추가했어요: 우유 사기')).toBeTruthy();
  expect(quick().props.value).toBe('빵 사기');
  expect(quickAdd()).toBeEnabled();
  await fireEvent.press(quickAdd());
  expect(await screen.findByText('오늘 내 집안일에 추가했어요: 빵 사기')).toBeTruthy();
  expect(requestIds()).toEqual(['request-1', 'request-2']);
});

test('S23-B a list left open past midnight saves a quick task under the new day', async () => {
  // Only the clock is replaced; timers and promises run as usual.
  jest.useFakeTimers({
    now: new Date('2026-12-23T14:59:00Z'),
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
      'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
  try {
    // 23:59 in Seoul on the 23rd.
    expect(householdToday()).toBe('2026-12-23');
    await show(<QuickTask householdId="home" me="me-account" onAdded={jest.fn()} />);
    await fireEvent.changeText(quick(), '우유 사기');
    jest.setSystemTime(new Date('2026-12-23T15:00:30Z'));
    await fireEvent.press(quickAdd());
    expect(await screen.findByText('오늘 내 집안일에 추가했어요: 우유 사기')).toBeTruthy();
    expect(jest.mocked(createTask).mock.calls[0][0]).toMatchObject({ title: '우유 사기', dueDate: '2026-12-24' });
  } finally {
    jest.useRealTimers();
  }
});
