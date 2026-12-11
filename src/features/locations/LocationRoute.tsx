import type { ReactNode } from 'react';
import { Stack } from 'expo-router';
import { RequireHousehold } from '@/features/household/RequireHousehold';
import type { Household } from '@/features/household/household';
import { Screen } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';

/** Location screens stack above the tabs: a native back header, then the guarded screen body. */
export function LocationRoute({ title, children }: { title: string; children: (household: Household) => ReactNode }) {
  return <>
    <Stack.Screen options={{
      headerShown: true, title: '', headerBackTitle: '뒤로', headerShadowVisible: false,
      headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.primary,
    }} />
    <RequireHousehold>{(household) => <Screen title={title} belowHeader>{children(household)}</Screen>}</RequireHousehold>
  </>;
}
