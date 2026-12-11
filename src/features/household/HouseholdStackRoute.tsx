import type { ReactNode } from 'react';
import { Stack } from 'expo-router';
import { RequireHousehold } from './RequireHousehold';
import type { Household } from './household';
import { Screen } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';

/** The native back header of every screen stacked above the tabs. */
export const stackHeaderOptions = {
  headerShown: true, title: '', headerBackTitle: '뒤로', headerShadowVisible: false,
  headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.primary,
};

/** Household screens stacked above the tabs: a native back header, then the guarded screen body. */
export function HouseholdStackRoute({ title, children }: { title: string; children: (household: Household) => ReactNode }) {
  return <>
    <Stack.Screen options={stackHeaderOptions} />
    <RequireHousehold>{(household) => <Screen title={title} belowHeader>{children(household)}</Screen>}</RequireHousehold>
  </>;
}
