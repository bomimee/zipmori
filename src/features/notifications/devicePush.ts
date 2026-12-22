import { isRunningInExpoGo } from 'expo';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';
import { commonErrorMessage } from '@/shared/errors';
import { notificationKinds, notificationPath, type NotificationKind } from './notifications';

/**
 * S17-C: this device's push. UNSUPPORTED is the web build; UNCONFIGURED is a build that can't make an Expo push
 * token (no EAS project, or Expo Go on Android); ASK can still show the OS prompt; BLOCKED needs the device settings
 * (TC-020).
 */
export type DevicePushState = 'UNSUPPORTED' | 'UNCONFIGURED' | 'GRANTED' | 'ASK' | 'BLOCKED';
export type PushTarget = { notificationId: number; householdId: string; kind: NotificationKind; path: string };

// Android 8+ shows pushes in a channel; Expo sends to "default" when the message names none.
export const androidChannelId = 'default';
const tokenKey = 'zipmori.push-token';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const pushPlatform = (): 'ios' | 'android' | null =>
  Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : null;

/**
 * The EAS project this build makes Expo push tokens for; null when it can't make one. Expo Go on Android has had
 * no remote push since SDK 53, and its token calls throw there.
 */
export function easProjectId(): string | null {
  if (Platform.OS === 'android' && isRunningInExpoGo()) return null;
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined;
  const id = Constants.easConfig?.projectId ?? extra?.eas?.projectId;
  return typeof id === 'string' && id ? id : null;
}

const allowed = (status: Notifications.NotificationPermissionsStatus) =>
  status.granted || status.ios?.status === IosAuthorizationStatus.PROVISIONAL;

/** SET-002: what this device allows now, without asking. */
export async function getDevicePushState(): Promise<DevicePushState> {
  if (!pushPlatform()) return 'UNSUPPORTED';
  if (!easProjectId()) return 'UNCONFIGURED';
  const status = await Notifications.getPermissionsAsync();
  if (allowed(status)) return 'GRANTED';
  return status.canAskAgain ? 'ASK' : 'BLOCKED';
}

/**
 * Registers this device's Expo push token for the signed-in account (it moves here from any other account).
 * Only `ask` shows the OS prompt; the app start never does. The token is kept on the device so sign-out can
 * turn it off, and is never logged.
 */
export async function registerDevicePush({ ask }: { ask: boolean }): Promise<DevicePushState> {
  const platform = pushPlatform();
  if (!platform) return 'UNSUPPORTED';
  const projectId = easProjectId();
  if (!projectId) return 'UNCONFIGURED';
  // Android 13 shows the permission prompt only once a channel exists.
  if (platform === 'android') {
    await Notifications.setNotificationChannelAsync(androidChannelId, { name: '집모리 알림', importance: AndroidImportance.HIGH });
  }
  let status = await Notifications.getPermissionsAsync();
  if (!allowed(status) && ask && status.canAskAgain) status = await Notifications.requestPermissionsAsync();
  if (!allowed(status)) return status.canAskAgain ? 'ASK' : 'BLOCKED';
  if (!supabase) throw new Error('Supabase is not configured');
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
  const { error } = await supabase.rpc('register_push_token', { p_token: token, p_platform: platform });
  if (error) throw error;
  await SecureStore.setItemAsync(tokenKey, token);
  return 'GRANTED';
}

/**
 * Sign-out cleanup: turns off this device's token for the account still signed in, before the session ends.
 * False when the server could not be told; the token is then kept so the next sign-in moves it.
 */
export async function releaseDevicePush(): Promise<boolean> {
  if (!pushPlatform()) return true;
  const token = await SecureStore.getItemAsync(tokenKey);
  if (!token) return true;
  if (!supabase) return false;
  try {
    const { error } = await supabase.rpc('unregister_push_token', { p_token: token });
    if (error) return false;
  } catch {
    return false;
  }
  await SecureStore.deleteItemAsync(tokenKey);
  return true;
}

/** Push data comes from outside the app: only well-formed IDs open anything. */
export function pushTarget(data: unknown): PushTarget | null {
  if (!data || typeof data !== 'object') return null;
  const { notificationId, householdId, kind, subjectId } = data as Record<string, unknown>;
  if (typeof notificationId !== 'string' || !/^[1-9][0-9]{0,15}$/.test(notificationId)) return null;
  if (typeof householdId !== 'string' || !uuid.test(householdId)) return null;
  if (!notificationKinds.includes(kind as NotificationKind)) return null;
  if (subjectId !== undefined && (typeof subjectId !== 'string' || !uuid.test(subjectId))) return null;
  // The source opens in its latest state (TC-019): its own screen says when it is done, deleted or out of reach.
  const path = notificationPath({ kind: kind as NotificationKind, subject_id: (subjectId as string | undefined) ?? null, source_state: 'OPEN' });
  return path ? { notificationId: Number(notificationId), householdId, kind: kind as NotificationKind, path } : null;
}

export function devicePushErrorMessage(error: unknown) {
  return commonErrorMessage(error) ?? '이 기기를 알림 받을 기기로 등록하지 못했어요. 잠시 후 다시 시도해 주세요.';
}
