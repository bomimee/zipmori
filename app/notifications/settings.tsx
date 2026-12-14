import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { NotificationSettingsView } from '@/features/notifications/NotificationSettingsView';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// SET-002, from the inbox. Settings belong to the account, not to the household on screen.
export default function NotificationSettingsRoute() {
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="알림 설정">{() => <NotificationSettingsView refreshSignal={signal} />}</HouseholdStackRoute>;
}
