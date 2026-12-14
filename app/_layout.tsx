import '../global.css';
import { PortalHost } from '@rn-primitives/portal';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { SignupConsentGate } from '@/features/auth/SignupConsentGate';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { MemberNamesProvider } from '@/features/household/MemberNames';
import { PushNotificationBridge } from '@/features/notifications/PushNotificationBridge';
import { AccountRestoreGate } from '@/features/profile/AccountRestoreGate';

export default function RootLayout() {
  return <SafeAreaProvider><AuthProvider><HouseholdProvider><MemberNamesProvider><StatusBar style="dark" /><Stack screenOptions={{ headerShown: false }} /><SignupConsentGate /><AccountRestoreGate /><PushNotificationBridge /><PortalHost /></MemberNamesProvider></HouseholdProvider></AuthProvider></SafeAreaProvider>;
}
