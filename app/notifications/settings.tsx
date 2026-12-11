import { AccountStackRoute } from '@/features/profile/AccountStackRoute';
import { NotificationSettingsView } from '@/features/notifications/NotificationSettingsView';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// SET-002, from the inbox or SET-003. Settings belong to the account, so no household is needed.
export default function NotificationSettingsRoute() {
  const signal = useFocusSignal();
  return <AccountStackRoute title="알림 설정">{() => <NotificationSettingsView refreshSignal={signal} />}</AccountStackRoute>;
}
