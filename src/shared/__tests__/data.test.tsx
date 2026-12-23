import { useEffect } from 'react';
import { AppState, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { useLoaded } from '../data';

type Rows = string[] | null;
type Loaded = { change: (update: (value: Rows) => Rows) => void; retry: () => void };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}
const read = jest.fn<Promise<Rows>, [{ id: string }]>();
// Module-level, as `useLoaded` asks: the same functions on every render.
const fetchRows = (params: { id: string }) => read(params);
const describeFailure = (error: unknown) => `failed: ${error instanceof Error ? error.message : 'unknown'}`;
let loaded: Loaded;

/** Shows what the hook gives as one line, "status:rows:error", and hands its functions to the test. */
function Probe({ id = 'one', signal = 0 }: { id?: string; signal?: number }) {
  const state = useLoaded(fetchRows, { id }, describeFailure, signal);
  const { change, retry } = state;
  useEffect(() => { loaded = { change, retry }; }, [change, retry]);
  return <Text testID="state">{`${state.status}:${state.value ? state.value.join(',') : '-'}:${state.error}`}</Text>;
}
const shown = () => screen.getByTestId('state').props.children as string;
const append = (row: string) => (rows: Rows) => [...(rows ?? []), row];

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
});
afterEach(() => { jest.restoreAllMocks(); });

test('S23-G what a command did shows on the copy at once, and the read that starts with it replaces it', async () => {
  read.mockResolvedValueOnce(['a']);
  const view = await render(<Probe />);
  expect(shown()).toBe('ready:a:');
  const next = deferred<Rows>();
  read.mockReturnValueOnce(next.promise);
  // The change and the new signal in one step, as a screen does after a command.
  await act(async () => {
    loaded.change(append('b'));
    view.rerender(<Probe signal={1} />);
  });
  expect(shown()).toBe('ready:a,b:');
  expect(read).toHaveBeenCalledTimes(2);
  // A second change before the read answers is made to the changed copy, not to the one first read.
  await act(async () => { loaded.change(append('c')); });
  expect(shown()).toBe('ready:a,b,c:');
  await act(async () => { next.resolve(['a', 'b', 'c', 'd']); });
  expect(shown()).toBe('ready:a,b,c,d:');
  expect(read).toHaveBeenCalledTimes(2);
  // The function is the same one on every render, so a command that began earlier still reaches the newest copy.
  const { change } = loaded;
  await view.rerender(<Probe signal={1} />);
  expect(loaded.change).toBe(change);
});

test('S23-G a read that began before a change is no longer shown once the signal changed; one that answers first is what the change is made to', async () => {
  read.mockResolvedValueOnce(['a']);
  const view = await render(<Probe />);
  expect(shown()).toBe('ready:a:');
  const { change } = loaded;
  // The screen is shown again: a read begins, and the last copy stays.
  const early = deferred<Rows>();
  read.mockReturnValueOnce(early.promise);
  await view.rerender(<Probe signal={1} />);
  expect(shown()).toBe('ready:a:');
  // The command finishes: its change and a new signal. The earlier read does not have the change.
  const late = deferred<Rows>();
  read.mockReturnValueOnce(late.promise);
  await act(async () => {
    change(append('b'));
    view.rerender(<Probe signal={2} />);
  });
  expect(shown()).toBe('ready:a,b:');
  await act(async () => { early.resolve(['a']); });
  expect(shown()).toBe('ready:a,b:');
  await act(async () => { late.resolve(['a', 'b']); });
  expect(shown()).toBe('ready:a,b:');
  expect(read).toHaveBeenCalledTimes(3);

  // A read that answers while the command is still on its way: the change is made to what it brought.
  const first = deferred<Rows>();
  read.mockReturnValueOnce(first.promise);
  await view.rerender(<Probe signal={3} />);
  await act(async () => { first.resolve(['x', 'y']); });
  expect(shown()).toBe('ready:x,y:');
  await act(async () => { change(append('z')); });
  expect(shown()).toBe('ready:x,y,z:');

  // Without a new signal a read that began before the change replaces the changed copy: that is why a screen gives one.
  const pending = deferred<Rows>();
  read.mockReturnValueOnce(pending.promise);
  await view.rerender(<Probe signal={4} />);
  await act(async () => { change(append('w')); });
  expect(shown()).toBe('ready:x,y,z,w:');
  await act(async () => { pending.resolve(['x']); });
  expect(shown()).toBe('ready:x:');
});

test('S23-G without a copy on screen a change does nothing', async () => {
  const update = jest.fn(append('b'));
  const first = deferred<Rows>();
  read.mockReturnValueOnce(first.promise);
  const view = await render(<Probe />);
  expect(shown()).toBe('loading:-:');
  // Still loading.
  await act(async () => { loaded.change(update); });
  expect(shown()).toBe('loading:-:');
  await act(async () => { first.reject(new Error('offline')); });
  expect(shown()).toBe('error:-:failed: offline');
  // Failed: the error stays as it is.
  await act(async () => { loaded.change(update); });
  expect(shown()).toBe('error:-:failed: offline');
  // Read, but there is no record.
  read.mockResolvedValueOnce(null);
  await act(async () => { loaded.retry(); });
  expect(shown()).toBe('ready:-:');
  await act(async () => { loaded.change(update); });
  expect(shown()).toBe('ready:-:');
  expect(update).not.toHaveBeenCalled();

  // With a copy it is called with that copy, and what it gives back is shown.
  read.mockResolvedValueOnce(['a']);
  await act(async () => { loaded.retry(); });
  expect(shown()).toBe('ready:a:');
  await act(async () => { loaded.change(update); });
  expect(shown()).toBe('ready:a,b:');
  expect(update).toHaveBeenCalledWith(['a']);
  // Another record is not the changed one: it loads as before, and the changed copy is not shown for it.
  const other = deferred<Rows>();
  read.mockReturnValueOnce(other.promise);
  await view.rerender(<Probe id="two" />);
  expect(shown()).toBe('loading:-:');
  expect(read).toHaveBeenLastCalledWith({ id: 'two' });
  await act(async () => { other.resolve(['q']); });
  expect(shown()).toBe('ready:q:');
});
