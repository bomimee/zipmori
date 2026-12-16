import { Tabs } from 'expo-router';
import { RequireHousehold } from '@/features/household/RequireHousehold';
import { colors } from '../../src/shared/ui/theme';
import { TabIcon } from '../../src/shared/ui/TabIcon';

export default function TabLayout() {
  return <RequireHousehold>{() => <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border } }}>
    <Tabs.Screen name="index" options={{ title: '홈', tabBarIcon: ({ color }) => <TabIcon name="home" color={color} /> }} />
    <Tabs.Screen name="items" options={{ title: '물건', tabBarIcon: ({ color }) => <TabIcon name="items" color={color} /> }} />
    <Tabs.Screen name="tasks" options={{ title: '할 일', tabBarIcon: ({ color }) => <TabIcon name="tasks" color={color} /> }} />
    <Tabs.Screen name="calendar" options={{ title: '일정', tabBarIcon: ({ color }) => <TabIcon name="calendar" color={color} /> }} />
    <Tabs.Screen name="family" options={{ title: '가족', tabBarIcon: ({ color }) => <TabIcon name="family" color={color} /> }} />
  </Tabs>}</RequireHousehold>;
}
