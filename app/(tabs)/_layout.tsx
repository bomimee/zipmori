import { Tabs } from 'expo-router';
import { RequireHousehold } from '@/features/household/RequireHousehold';
import { colors } from '../../src/shared/ui/theme';
import { TabIcon, tabIconSize } from '../../src/shared/ui/TabIcon';

export default function TabLayout() {
  return <RequireHousehold>{() => <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border }, tabBarIconStyle: tabIconSize }}>
    <Tabs.Screen name="index" options={{ title: '홈', tabBarIcon: ({ focused }) => <TabIcon name="home" focused={focused} /> }} />
    <Tabs.Screen name="items" options={{ title: '물건', tabBarIcon: ({ focused }) => <TabIcon name="items" focused={focused} /> }} />
    <Tabs.Screen name="tasks" options={{ title: '집안일', tabBarIcon: ({ focused }) => <TabIcon name="tasks" focused={focused} /> }} />
    <Tabs.Screen name="shopping" options={{ title: '장보기', tabBarIcon: ({ focused }) => <TabIcon name="shopping" focused={focused} /> }} />
    <Tabs.Screen name="family" options={{ title: '가족', tabBarIcon: ({ focused }) => <TabIcon name="family" focused={focused} /> }} />
  </Tabs>}</RequireHousehold>;
}
