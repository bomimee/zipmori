import { useRouter } from 'expo-router';
import { AccountStackRoute } from '@/features/profile/AccountStackRoute';
import { ProfileView } from '@/features/profile/ProfileView';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// SET-001 (FAM001_BTN_Profile). Back returns to where it was opened from.
export default function ProfileRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  return <AccountStackRoute title="내 프로필">{(session) => <ProfileView key={session.user.id} session={session} refreshSignal={signal}
    onAccountSettings={() => router.push('/settings')} onEditAvatar={() => router.push('/settings/avatar')} />}</AccountStackRoute>;
}
