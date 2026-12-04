import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '@/features/auth/AuthProvider';
import { FamilyScreen } from '@/features/household/FamilyScreen';
import { HouseholdStatus } from '@/features/household/HouseholdStatus';

export default function HouseholdsRoute() {
  const { loading, session } = useAuth();
  const router = useRouter();
  if (loading) return <HouseholdStatus />;
  if (!session) return <Redirect href="/start" />;
  return <FamilyScreen mode="entry" onContinue={() => router.replace('/(tabs)')} />;
}
