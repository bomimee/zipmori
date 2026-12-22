import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { Platform } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { PushNotificationBridge } from '../PushNotificationBridge';
import { easProjectId, registerDevicePush } from '../devicePush';
import { markNotificationsRead } from '../notifications';

const DEFAULT_ACTION = 'expo.modules.notifications.actions.DEFAULT';
jest.mock('expo-notifications', () => ({
  DEFAULT_ACTION_IDENTIFIER: 'expo.modules.notifications.actions.DEFAULT',
  setNotificationHandler: jest.fn(), getLastNotificationResponseAsync: jest.fn(), clearLastNotificationResponseAsync: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(), addPushTokenListener: jest.fn(),
}));
jest.mock('expo-router', () => ({ useRouter: jest.fn() }));
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/household/HouseholdProvider', () => ({ useHousehold: jest.fn() }));
jest.mock('../devicePush', () => ({ ...jest.requireActual('../devicePush'), registerDevicePush: jest.fn(), easProjectId: jest.fn() }));
jest.mock('../notifications', () => ({ ...jest.requireActual('../notifications'), markNotificationsRead: jest.fn() }));

const home = '11111111-2222-4333-8444-555555555555';
const away = '99999999-2222-4333-8444-555555555555';
const subject = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const response = (identifier: string, data: unknown, actionIdentifier = DEFAULT_ACTION) =>
  ({ actionIdentifier, notification: { request: { identifier, content: { data } } } }) as never;
const taskTap = (identifier: string, householdId = home) =>
  response(identifier, { notificationId: '42', householdId, kind: 'TASK', subjectId: subject });

const router = { push: jest.fn() };
const refresh = jest.fn<Promise<boolean>, [string?]>();
let signedIn = true;
let status: 'loading' | 'ready' | 'error' = 'ready';
let tapped: (value: never) => void = () => undefined;
let tokenChanged: () => void = () => undefined;
const removed = { response: jest.fn(), token: jest.fn() };

beforeEach(() => {
  jest.resetAllMocks();
  signedIn = true;
  status = 'ready';
  jest.replaceProperty(Platform, 'OS', 'ios');
  jest.mocked(useRouter).mockReturnValue(router as never);
  jest.mocked(useAuth).mockImplementation(() => ({ session: signedIn ? { user: { id: 'user-1' } } : null }) as never);
  jest.mocked(useHousehold).mockImplementation(() => ({ status, refresh }) as never);
  jest.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValue(null);
  jest.mocked(Notifications.clearLastNotificationResponseAsync).mockResolvedValue();
  jest.mocked(Notifications.addNotificationResponseReceivedListener).mockImplementation((listener) => {
    tapped = listener as never;
    return { remove: removed.response } as never;
  });
  jest.mocked(Notifications.addPushTokenListener).mockImplementation((listener) => {
    tokenChanged = listener as never;
    return { remove: removed.token } as never;
  });
  jest.mocked(registerDevicePush).mockResolvedValue('GRANTED');
  jest.mocked(easProjectId).mockReturnValue('project-1');
  jest.mocked(markNotificationsRead).mockResolvedValue(1);
  refresh.mockResolvedValue(true);
});
afterEach(() => { jest.restoreAllMocks(); });

test('the tap that opened the app switches to its household, opens the source and reads the row, once', async () => {
  jest.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValue(taskTap('push-1', away));
  const view = await render(<PushNotificationBridge />);
  await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/tasks/${subject}`));
  expect(refresh).toHaveBeenCalledWith(away);
  expect(markNotificationsRead).toHaveBeenCalledWith(away, [42]);
  expect(Notifications.clearLastNotificationResponseAsync).toHaveBeenCalled();
  expect(registerDevicePush).toHaveBeenCalledWith({ ask: false });
  const handler = jest.mocked(Notifications.setNotificationHandler).mock.calls[0][0];
  expect(await handler!.handleNotification({} as never)).toEqual({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false });

  // The same response again (listener after the launch response) opens nothing more; a new tap does.
  await act(async () => { tapped(taskTap('push-1', away)); });
  expect(router.push).toHaveBeenCalledTimes(1);
  await act(async () => { tapped(response('push-2', { notificationId: '43', householdId: home, kind: 'FAMILY' })); });
  await waitFor(() => expect(router.push).toHaveBeenLastCalledWith('/activity'));
  expect(markNotificationsRead).toHaveBeenLastCalledWith(home, [43]);

  // A new token from the OS is registered again; leaving removes the listeners.
  await act(async () => { tokenChanged(); });
  expect(registerDevicePush).toHaveBeenCalledTimes(2);
  await view.unmount();
  expect(removed.response).toHaveBeenCalled();
  expect(removed.token).toHaveBeenCalled();
  expect(Notifications.setNotificationHandler).toHaveBeenLastCalledWith(null);
});

test('a tap waits for sign-in and the household list; a household no longer joined opens the inbox instead', async () => {
  signedIn = false;
  status = 'loading';
  const view = await render(<PushNotificationBridge />);
  await act(async () => { tapped(taskTap('push-3', away)); });
  expect(refresh).not.toHaveBeenCalled();
  expect(registerDevicePush).not.toHaveBeenCalled();

  signedIn = true;
  refresh.mockResolvedValue(false);
  await view.rerender(<PushNotificationBridge />);
  expect(refresh).not.toHaveBeenCalled();
  status = 'ready';
  await view.rerender(<PushNotificationBridge />);
  await waitFor(() => expect(router.push).toHaveBeenCalledWith('/notifications'));
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(markNotificationsRead).not.toHaveBeenCalled();
  expect(registerDevicePush).toHaveBeenCalledWith({ ask: false });

  // A foreground refresh superseded the first answer: the second one decides.
  refresh.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await act(async () => { tapped(taskTap('push-4')); });
  await waitFor(() => expect(router.push).toHaveBeenLastCalledWith(`/tasks/${subject}`));
});

test('a build that makes no push token (Expo Go on Android) registers nothing and adds no token listener; taps still open', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.mocked(easProjectId).mockReturnValue(null);
  jest.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValue(taskTap('push-8'));
  await render(<PushNotificationBridge />);
  await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/tasks/${subject}`));
  expect(Notifications.addPushTokenListener).not.toHaveBeenCalled();
  expect(registerDevicePush).not.toHaveBeenCalled();
});

test('other actions, malformed data and the web build open nothing', async () => {
  const view = await render(<PushNotificationBridge />);
  await act(async () => {
    tapped(response('push-5', { notificationId: '42', householdId: home, kind: 'TASK', subjectId: subject }, 'dismiss'));
    tapped(response('push-6', { notificationId: '42', householdId: home, kind: 'TASK' }));
    tapped(response('push-7', { householdId: home, kind: 'FAMILY' }));
  });
  expect(refresh).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
  await view.unmount();

  jest.resetAllMocks();
  jest.mocked(useRouter).mockReturnValue(router as never);
  jest.mocked(useAuth).mockImplementation(() => ({ session: { user: { id: 'user-1' } } }) as never);
  jest.mocked(useHousehold).mockImplementation(() => ({ status: 'ready', refresh }) as never);
  jest.replaceProperty(Platform, 'OS', 'web');
  await render(<PushNotificationBridge />);
  expect(Notifications.setNotificationHandler).not.toHaveBeenCalled();
  expect(Notifications.addNotificationResponseReceivedListener).not.toHaveBeenCalled();
  expect(registerDevicePush).not.toHaveBeenCalled();
});
