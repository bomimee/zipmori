import '../global.css';
// The weight's own entry point: the package root would bundle the unused regular weight (8.4MB) too.
import { GowunBatang_700Bold } from '@expo-google-fonts/gowun-batang/700Bold';
import { useFonts } from 'expo-font';
import { PortalHost } from '@rn-primitives/portal';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { SignupConsentGate } from '@/features/auth/SignupConsentGate';
import { AgeGate } from '@/features/guardian/AgeGate';
import { HouseholdProvider } from '@/features/household/HouseholdProvider';
import { MemberNamesProvider } from '@/features/household/MemberNames';
import { NoticeGate } from '@/features/notices/NoticeGate';
import { PushNotificationBridge } from '@/features/notifications/PushNotificationBridge';
import { AccountRestoreGate } from '@/features/profile/AccountRestoreGate';
import { HeartBurstLayer } from '@/features/stickers/HeartBurstLayer';
import { holdSplash, useReleaseSplash } from '@/shared/ui/splash';

holdSplash();

export default function RootLayout() {
  // The heading font ships in the app, so native waits the moment it takes to load, behind the splash. The web fetches
  // the file and shows the fallback font meanwhile rather than a blank page. If it fails, headings keep the system font.
  const [fontsLoaded, fontError] = useFonts({ GowunBatang_700Bold });
  const ready = fontsLoaded || !!fontError || Platform.OS === 'web';
  useReleaseSplash(ready);
  if (!ready) return null;
  return <SafeAreaProvider><AuthProvider><HouseholdProvider><MemberNamesProvider><StatusBar style="dark" /><Stack screenOptions={{ headerShown: false }} /><SignupConsentGate /><NoticeGate /><AgeGate /><AccountRestoreGate /><PushNotificationBridge /><HeartBurstLayer /><PortalHost /></MemberNamesProvider></HouseholdProvider></AuthProvider></SafeAreaProvider>;
}
