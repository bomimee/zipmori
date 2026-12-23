import { useRouter } from 'expo-router';
import { FamilyScreen } from '@/features/household/FamilyScreen';
import { useAuth } from '@/features/auth/AuthProvider';

export default function Family() {
  const router = useRouter();
  const { session } = useAuth();
  return <FamilyScreen key={session?.user.id ?? ''} onOpenActivity={() => router.push('/activity')}
    onOpenMemberActivity={(member) => router.push({ pathname: '/activity', params: { member } })}
    onOpenBirthdays={() => router.push('/deadlines?category=BIRTHDAY')}
    onOpenProfile={() => router.push('/settings/profile')} onOpenSettings={() => router.push('/settings')} />;
}
