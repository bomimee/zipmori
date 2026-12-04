import '../global.css';
import { PortalHost } from '@rn-primitives/portal';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';

export default function RootLayout() {
  return <SafeAreaProvider><AuthProvider><HouseholdProvider><StatusBar style="dark" /><Stack screenOptions={{ headerShown: false }} /><PortalHost /></HouseholdProvider></AuthProvider></SafeAreaProvider>;
}
