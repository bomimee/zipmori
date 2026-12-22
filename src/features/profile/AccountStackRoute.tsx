import type { ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Redirect, Stack } from 'expo-router';
import { useAuth } from '@/features/auth/AuthProvider';
import { stackHeaderOptions } from '@/features/household/HouseholdStackRoute';
import { HouseholdStatus } from '@/features/household/HouseholdStatus';
import { Screen } from '@/shared/ui/components';

/**
 * Account screens (SET-001, SET-003) stacked above the tabs: signed in is enough, no household needed. `bare`: the
 * children lay out the whole screen themselves (S22-A: the avatar editor pins its preview).
 */
export function AccountStackRoute({ title, children, bare = false }: { title: string; children: (session: Session) => ReactNode; bare?: boolean }) {
  const { session, loading } = useAuth();
  return <>
    <Stack.Screen options={stackHeaderOptions} />
    {loading ? <HouseholdStatus /> : !session ? <Redirect href="/start" /> : bare ? children(session) : <Screen title={title} belowHeader>{children(session)}</Screen>}
  </>;
}
