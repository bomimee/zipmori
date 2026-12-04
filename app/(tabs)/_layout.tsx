import { Redirect, Tabs } from 'expo-router';
import { useAuth } from '@/features/auth/AuthProvider';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { HouseholdStatus } from '@/features/household/HouseholdStatus';
import { colors } from '../../src/shared/ui/theme';
import { TabIcon } from '../../src/shared/ui/TabIcon';

export default function TabLayout() {
  const { session, loading } = useAuth();
  const { status, selected } = useHousehold();
  if (loading) return <HouseholdStatus />;
  if (!session) return <Redirect href="/start" />;
  if (status !== 'ready') return <HouseholdStatus />;
  if (!selected) return <Redirect href="/households" />;
  return <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted }}>
    <Tabs.Screen name="index" options={{ title: '홈', tabBarIcon: ({ color }) => <TabIcon name="home" color={color} /> }} />
    <Tabs.Screen name="items" options={{ title: '물건', tabBarIcon: ({ color }) => <TabIcon name="items" color={color} /> }} />
    <Tabs.Screen name="tasks" options={{ title: '할 일', tabBarIcon: ({ color }) => <TabIcon name="tasks" color={color} /> }} />
    <Tabs.Screen name="calendar" options={{ title: '일정', tabBarIcon: ({ color }) => <TabIcon name="calendar" color={color} /> }} />
    <Tabs.Screen name="family" options={{ title: '가족', tabBarIcon: ({ color }) => <TabIcon name="family" color={color} /> }} />
  </Tabs>;
}
