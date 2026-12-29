import { useRouter } from 'expo-router';
import { AccountSettingsView } from '@/features/profile/AccountSettingsView';
import { AccountStackRoute } from '@/features/profile/AccountStackRoute';

// SET-003, from the family tab or SET-001. Signed in is enough; no household is needed.
export default function AccountSettingsRoute() {
  const router = useRouter();
  return <AccountStackRoute title="계정 설정">{(session) => <AccountSettingsView session={session}
    onProfile={() => router.push('/settings/profile')} onNotifications={() => router.push('/notifications/settings')}
    onCalendarColors={() => router.push('/settings/calendar-colors')}
    onHousehold={() => router.dismissTo('/family')} onWithdraw={() => router.push('/settings/delete-account')}
    onOpenSource={() => router.push('/settings/licenses')} />}</AccountStackRoute>;
}
