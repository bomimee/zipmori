import { Redirect } from 'expo-router';
import { AuthScreen } from '@/features/auth/AuthScreen';
import { useAuth } from '@/features/auth/AuthProvider';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { HouseholdStatus } from '@/features/household/HouseholdStatus';

export default function EntryRoute() {
  const { session, loading } = useAuth();
  const { status, selected } = useHousehold();
  if (loading) return <HouseholdStatus />;
  if (!session) return <AuthScreen />;
  if (status !== 'ready') return <HouseholdStatus />;
  return <Redirect href={selected ? '/(tabs)' : '/households'} />;
}
