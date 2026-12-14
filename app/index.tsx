import { useEffect } from 'react';
import { Redirect } from 'expo-router';
import { AuthScreen } from '@/features/auth/AuthScreen';
import { useAuth } from '@/features/auth/AuthProvider';
import { clearAuthNotice, pendingAuthNotice } from '@/features/auth/authNotice';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { HouseholdStatus } from '@/features/household/HouseholdStatus';

export default function EntryRoute() {
  const { session, loading } = useAuth();
  const { status, selected } = useHousehold();
  // A notice left for the sign-in screen (S18-D withdrawal) is shown until someone signs in.
  useEffect(() => { if (session) clearAuthNotice(); }, [session]);
  if (loading) return <HouseholdStatus />;
  if (!session) return <AuthScreen notice={pendingAuthNotice()} />;
  if (status !== 'ready') return <HouseholdStatus />;
  return <Redirect href={selected ? '/(tabs)' : '/households'} />;
}
