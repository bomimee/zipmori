import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';
import { easProjectId, getDevicePushState, pushTarget, registerDevicePush, releaseDevicePush } from '../devicePush';

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(), requestPermissionsAsync: jest.fn(), getExpoPushTokenAsync: jest.fn(), setNotificationChannelAsync: jest.fn(),
  AndroidImportance: { HIGH: 6 }, IosAuthorizationStatus: { PROVISIONAL: 3 },
}));
jest.mock('expo', () => ({ ...jest.requireActual('expo'), isRunningInExpoGo: jest.fn() }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: {} }, easConfig: null } }));
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }));

const household = '11111111-2222-4333-8444-555555555555';
const subject = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const permission = (granted: boolean, canAskAgain = true, ios?: number) =>
  ({ granted, canAskAgain, status: granted ? 'granted' : 'denied', expires: 'never', ...(ios === undefined ? {} : { ios: { status: ios } }) }) as never;
const stored = new Map<string, string>();
const constants = Constants as unknown as { expoConfig: { extra: Record<string, unknown> }; easConfig: { projectId?: string } | null };
const platform = (os: 'ios' | 'android' | 'web') => jest.replaceProperty(Platform, 'OS', os);

beforeEach(() => {
  jest.resetAllMocks();
  stored.clear();
  platform('ios');
  constants.easConfig = { projectId: 'project-1' };
  constants.expoConfig.extra = {};
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => stored.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { stored.set(key, value); });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => { stored.delete(key); });
  jest.mocked(Notifications.getExpoPushTokenAsync).mockResolvedValue({ type: 'expo', data: 'ExponentPushToken[device-1]' });
  jest.mocked(supabase!.rpc).mockResolvedValue({ data: true, error: null } as never);
});
afterEach(() => { jest.restoreAllMocks(); });

test('push data opens only well-formed IDs, as the source path (TC-019 shows its latest state there)', () => {
  expect(pushTarget({ notificationId: '42', householdId: household, kind: 'TASK', subjectId: subject }))
    .toEqual({ notificationId: 42, householdId: household, kind: 'TASK', path: `/tasks/${subject}` });
  expect(pushTarget({ notificationId: '7', householdId: household, kind: 'CONSUMABLE', subjectId: subject })?.path).toBe(`/consumables/${subject}`);
  expect(pushTarget({ notificationId: '8', householdId: household, kind: 'DEADLINE', subjectId: subject })?.path).toBe(`/deadlines/${subject}`);
  expect(pushTarget({ notificationId: '9', householdId: household, kind: 'FAMILY' })?.path).toBe('/activity');
  // S23-D: the push of a thanks opens the task it is for.
  expect(pushTarget({ notificationId: '10', householdId: household, kind: 'THANKS', subjectId: subject }))
    .toEqual({ notificationId: 10, householdId: household, kind: 'THANKS', path: `/tasks/${subject}` });
  // S23-J-B: the push of the week's news opens the household's weeks.
  expect(pushTarget({ notificationId: '11', householdId: household, kind: 'NEWS' }))
    .toEqual({ notificationId: 11, householdId: household, kind: 'NEWS', path: '/news' });
  // S24-B-B: the push of a use-by date opens the fridge.
  expect(pushTarget({ notificationId: '12', householdId: household, kind: 'FRIDGE' }))
    .toEqual({ notificationId: 12, householdId: household, kind: 'FRIDGE', path: '/fridge' });
  for (const data of [null, 'TASK', {}, { notificationId: '0', householdId: household, kind: 'FAMILY' },
    { notificationId: '1e3', householdId: household, kind: 'FAMILY' }, { notificationId: 3, householdId: household, kind: 'FAMILY' },
    { notificationId: '1', householdId: 'home', kind: 'FAMILY' }, { notificationId: '1', householdId: household, kind: 'ITEM', subjectId: subject },
    { notificationId: '1', householdId: household, kind: 'TASK' }, { notificationId: '1', householdId: household, kind: 'TASK', subjectId: '../settings' },
    { notificationId: '1', householdId: household, kind: 'THANKS' }, { notificationId: '1', householdId: household, kind: 'THANK', subjectId: subject },
    { notificationId: '1', householdId: household, kind: 'FAMILY', subjectId: 5 }]) {
    expect(pushTarget(data)).toBeNull();
  }
});

test('the device state is read without asking; web and builds without an EAS project have no push', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
  expect(await getDevicePushState()).toBe('GRANTED');
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, false, 3));
  expect(await getDevicePushState()).toBe('GRANTED');
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, true));
  expect(await getDevicePushState()).toBe('ASK');
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, false));
  expect(await getDevicePushState()).toBe('BLOCKED');
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();

  constants.easConfig = null;
  expect(await getDevicePushState()).toBe('UNCONFIGURED');
  constants.expoConfig.extra = { eas: { projectId: 'project-2' } };
  expect(await getDevicePushState()).toBe('BLOCKED');
  platform('web');
  expect(await getDevicePushState()).toBe('UNSUPPORTED');
  expect(await registerDevicePush({ ask: true })).toBe('UNSUPPORTED');
  expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
});

test('Expo Go on Android makes no push token since SDK 53: it counts as a build without push; iOS and other builds keep it', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
  platform('android');
  jest.mocked(isRunningInExpoGo).mockReturnValue(true);
  expect(easProjectId()).toBeNull();
  expect(await getDevicePushState()).toBe('UNCONFIGURED');
  expect(await registerDevicePush({ ask: true })).toBe('UNCONFIGURED');
  expect(Notifications.setNotificationChannelAsync).not.toHaveBeenCalled();
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();

  // Expo Go on iOS still makes one, and so does an Android build that is not Expo Go.
  platform('ios');
  expect(await registerDevicePush({ ask: false })).toBe('GRANTED');
  platform('android');
  jest.mocked(isRunningInExpoGo).mockReturnValue(false);
  expect(easProjectId()).toBe('project-1');
  expect(await registerDevicePush({ ask: false })).toBe('GRANTED');
  expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledTimes(2);
});

test('registering asks the OS only when told to, then sends the token for this account and keeps it here', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, true));
  expect(await registerDevicePush({ ask: false })).toBe('ASK');
  expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(supabase!.rpc).not.toHaveBeenCalled();

  jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValue(permission(true));
  expect(await registerDevicePush({ ask: true })).toBe('GRANTED');
  expect(Notifications.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'project-1' });
  expect(supabase!.rpc).toHaveBeenCalledWith('register_push_token', { p_token: 'ExponentPushToken[device-1]', p_platform: 'ios' });
  expect([...stored.values()]).toEqual(['ExponentPushToken[device-1]']);
  expect(Notifications.setNotificationChannelAsync).not.toHaveBeenCalled();

  // Android: the channel exists before the prompt (Android 13), and the refusal is final.
  platform('android');
  jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValue(permission(false, false));
  expect(await registerDevicePush({ ask: true })).toBe('BLOCKED');
  expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith('default', { name: '집모리 알림', importance: 6 });
  expect(jest.mocked(Notifications.setNotificationChannelAsync).mock.invocationCallOrder[0])
    .toBeLessThan(jest.mocked(Notifications.requestPermissionsAsync).mock.invocationCallOrder[1]);
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(false, false));
  expect(await registerDevicePush({ ask: true })).toBe('BLOCKED');
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(2);

  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue(permission(true));
  stored.clear();
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'VALIDATION_ERROR' } } as never);
  await expect(registerDevicePush({ ask: false })).rejects.toMatchObject({ code: '22023' });
  expect(stored.size).toBe(0);
  expect(await registerDevicePush({ ask: false })).toBe('GRANTED');
  expect(supabase!.rpc).toHaveBeenLastCalledWith('register_push_token', { p_token: 'ExponentPushToken[device-1]', p_platform: 'android' });
});

test('sign-out turns off only the token this device registered, and keeps it if the server could not be told', async () => {
  expect(await releaseDevicePush()).toBe(true);
  expect(supabase!.rpc).not.toHaveBeenCalled();

  stored.set('zipmori.push-token', 'ExponentPushToken[device-1]');
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: null, error: { message: 'Network request failed' } } as never);
  expect(await releaseDevicePush()).toBe(false);
  jest.mocked(supabase!.rpc).mockRejectedValueOnce(new Error('offline'));
  expect(await releaseDevicePush()).toBe(false);
  expect(stored.get('zipmori.push-token')).toBe('ExponentPushToken[device-1]');

  // Already moved to another account here: the server changes nothing, and this device forgets it.
  jest.mocked(supabase!.rpc).mockResolvedValueOnce({ data: false, error: null } as never);
  expect(await releaseDevicePush()).toBe(true);
  expect(supabase!.rpc).toHaveBeenLastCalledWith('unregister_push_token', { p_token: 'ExponentPushToken[device-1]' });
  expect(stored.size).toBe(0);
  platform('web');
  stored.set('zipmori.push-token', 'ExponentPushToken[device-1]');
  expect(await releaseDevicePush()).toBe(true);
  expect(supabase!.rpc).toHaveBeenCalledTimes(3);
});
