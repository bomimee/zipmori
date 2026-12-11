import { useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { NotificationInbox } from '@/features/notifications/NotificationInbox';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// COM-004, from the home tab (HOM001_BTN_Notification). A row opens its source, which checks access again.
export default function NotificationsRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="알림">{(household) => <NotificationInbox key={household.id} householdId={household.id}
    refreshSignal={signal} onOpen={(_row, path) => router.push(path)} onSettings={() => router.push('/notifications/settings')} />}</HouseholdStackRoute>;
}
