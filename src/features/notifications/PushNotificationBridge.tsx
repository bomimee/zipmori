import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/features/auth/AuthProvider';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { easProjectId, pushPlatform, pushTarget, registerDevicePush, type PushTarget } from './devicePush';
import { markNotificationsRead } from './notifications';

/**
 * S17-C, mounted once under the providers: keeps this device's token with the signed-in account and opens the
 * source of a tapped push in its household. Renders nothing, and does nothing on the web build.
 */
export function PushNotificationBridge() {
  const { session } = useAuth();
  const { status, refresh } = useHousehold();
  const router = useRouter();
  const userId = session?.user.id ?? '';
  const [target, setTarget] = useState<PushTarget | null>(null);
  const handled = useRef(new Set<string>());

  useEffect(() => {
    if (!pushPlatform()) return;
    // A push that arrives while the app is open still shows; the server already kept it out of quiet hours.
    Notifications.setNotificationHandler({
      handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
    });
    const take = (response: Notifications.NotificationResponse | null) => {
      if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const key = response.notification.request.identifier;
      if (handled.current.has(key)) return;
      handled.current.add(key);
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined);
      const next = pushTarget(response.notification.request.content.data);
      if (next) setTarget(next);
    };
    // The tap that opened the app, then taps while it runs.
    void Notifications.getLastNotificationResponseAsync().then(take, () => undefined);
    const subscription = Notifications.addNotificationResponseReceivedListener(take);
    return () => {
      subscription.remove();
      Notifications.setNotificationHandler(null);
    };
  }, []);

  // Never prompts: the OS question is asked from SET-002. A new account here takes the token over. A build that
  // can't make a token has nothing to register, and Expo Go on Android throws on the token listener.
  useEffect(() => {
    if (!userId || !pushPlatform() || !easProjectId()) return;
    const register = () => { void registerDevicePush({ ask: false }).catch(() => undefined); };
    register();
    const subscription = Notifications.addPushTokenListener(register);
    return () => subscription.remove();
  }, [userId]);

  const ready = Boolean(userId) && status !== 'loading';
  useEffect(() => {
    if (!target || !ready) return;
    let active = true;
    void (async () => {
      // Membership is checked on a fresh list; a foreground refresh started at the same time can supersede the
      // first request, so one more answers from the latest list.
      const selected = await refresh(target.householdId) || (active && await refresh(target.householdId));
      if (!active) return;
      setTarget(null);
      // No longer a member (or the list failed): the inbox of the household in use, never the source.
      if (!selected) {
        router.push('/notifications');
        return;
      }
      void markNotificationsRead(target.householdId, [target.notificationId]).catch(() => undefined);
      router.push(target.path);
    })();
    return () => { active = false; };
  }, [target, ready, refresh, router]);

  return null;
}
