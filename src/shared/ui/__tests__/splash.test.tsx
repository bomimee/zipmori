import { render } from '@testing-library/react-native';
import * as SplashScreen from 'expo-splash-screen';
import { holdSplash, useReleaseSplash } from '../splash';

jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(() => Promise.resolve(true)),
  hideAsync: jest.fn(() => Promise.resolve()),
}));

declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync: (file: string, encoding: 'utf8') => string }>('fs');
const { join } = jest.requireActual<{ join: (...parts: string[]) => string }>('path');

const prevent = SplashScreen.preventAutoHideAsync as jest.Mock;
const hide = SplashScreen.hideAsync as jest.Mock;

function Probe({ ready }: { ready: boolean }) {
  useReleaseSplash(ready);
  return null;
}

beforeEach(() => {
  prevent.mockClear();
  hide.mockClear();
});

test('the splash stays while the app is not ready, and hides once when it is', async () => {
  const view = await render(<Probe ready={false} />);
  expect(hide).not.toHaveBeenCalled();
  await view.rerender(<Probe ready={false} />);
  expect(hide).not.toHaveBeenCalled();
  await view.rerender(<Probe ready />);
  expect(hide).toHaveBeenCalledTimes(1);
  await view.rerender(<Probe ready />);
  expect(hide).toHaveBeenCalledTimes(1);
});

test('a failing native call does not throw out of the layout', async () => {
  prevent.mockReturnValueOnce(Promise.reject(new Error('no splash')));
  hide.mockReturnValueOnce(Promise.reject(new Error('no splash')));
  expect(() => holdSplash()).not.toThrow();
  await render(<Probe ready />);
  // Let the rejected promises settle: an unhandled rejection would fail the test run.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(prevent).toHaveBeenCalledTimes(1);
  expect(hide).toHaveBeenCalledTimes(1);
});

test('the root layout holds the splash at load and releases it before it would draw nothing', () => {
  const layout = readFileSync(join(__dirname, '../../../../app/_layout.tsx'), 'utf8');
  // At module scope: inside the component it would run after the router already hid the splash.
  expect(layout).toMatch(/^holdSplash\(\);$/m);
  const release = layout.indexOf('useReleaseSplash(ready);');
  expect(release).toBeGreaterThan(-1);
  // The hook must run on every render, so it comes before the early return.
  expect(release).toBeLessThan(layout.indexOf('if (!ready) return null;'));
});
