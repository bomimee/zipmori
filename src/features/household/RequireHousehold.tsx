import type { ReactNode } from 'react';
import { Redirect } from 'expo-router';
import { useAuth } from '@/features/auth/AuthProvider';
import { useHousehold } from './HouseholdProvider';
import { HouseholdStatus } from './HouseholdStatus';
import type { Household } from './household';

/** Renders household screens only for a signed-in account with a verified, selected household. */
export function RequireHousehold({ children }: { children: (household: Household) => ReactNode }) {
  const { session, loading } = useAuth();
  const { status, selected } = useHousehold();
  if (loading) return <HouseholdStatus />;
  if (!session) return <Redirect href="/start" />;
  if (status !== 'ready') return <HouseholdStatus />;
  if (!selected) return <Redirect href="/households" />;
  return <>{children(selected)}</>;
}
