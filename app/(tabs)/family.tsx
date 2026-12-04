import { FamilyScreen } from '@/features/household/FamilyScreen';
import { useAuth } from '@/features/auth/AuthProvider';

export default function Family() {
  const { session } = useAuth();
  return <FamilyScreen key={session?.user.id ?? ''} />;
}
