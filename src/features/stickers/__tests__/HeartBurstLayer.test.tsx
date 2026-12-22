import { AccessibilityInfo } from 'react-native';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { celebrateHearts } from '../heartBurst';
import { HeartBurstLayer } from '../HeartBurstLayer';

// S22-C: the flying hearts over every screen. Drawing only: hidden from screen readers, which hear the message.
// Real timers: the whole flight takes about three seconds.
jest.setTimeout(30_000);
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 24, bottom: 0, left: 0, right: 0 } };
const hidden = { includeHiddenElements: true };
const slow = { timeout: 8000 };

afterEach(() => { jest.restoreAllMocks(); });

async function show() {
  await render(<SafeAreaProvider initialMetrics={metrics}><HeartBurstLayer /></SafeAreaProvider>);
}

test('earned hearts fly into the jar, whose count goes from before to after, then all of it goes away', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  await show();
  expect(screen.queryByTestId('heart-jar', hidden)).toBeNull();

  await act(async () => { celebrateHearts({ earned: 2, total: 9 }); });
  expect(screen.getAllByTestId('flying-heart', hidden)).toHaveLength(5);
  expect(screen.getByTestId('heart-jar', hidden)).toHaveTextContent('7');
  expect(screen.queryByTestId('opened-sticker', hidden)).toBeNull();
  // Nothing of it is read or touched.
  expect(screen.queryByTestId('heart-jar')).toBeNull();

  await waitFor(() => expect(screen.getByTestId('heart-jar', hidden)).toHaveTextContent('9'), slow);
  await waitFor(() => expect(screen.queryByTestId('heart-jar', hidden)).toBeNull(), slow);
});

test('a sticker the hearts opened pops out; with reduced motion only the jar shows the new count', async () => {
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await show();
  await act(async () => { celebrateHearts({ earned: 1, total: 10, sticker: 'lamp' }); });
  expect(screen.getAllByTestId('flying-heart', hidden)).toHaveLength(3);
  expect(screen.getByTestId('opened-sticker', hidden)).toHaveTextContent('새 스티커!');
  await waitFor(() => expect(screen.getByTestId('heart-jar', hidden)).toHaveTextContent('10'), slow);
  await waitFor(() => expect(screen.queryByTestId('opened-sticker', hidden)).toBeNull(), slow);
});
