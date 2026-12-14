import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import { useAuth } from '@/features/auth/AuthProvider';
import { parseOAuthCallback, SocialAuthError, socialErrorMessage } from '@/features/auth/socialAuth';
import { Body, Button, Card, Screen, StatusMessage } from '@/shared/ui/components';

// S18-C: where a social sign-in or link returns. On a phone the browser sheet already gave the link to the screen
// that opened it (Android also routes it here), so this only steps back. On the web the whole page comes back here
// and the app client reads the session from the link; then it goes on (to SET-003 after a link).
export default function AuthCallbackRoute({ web = Platform.OS === 'web' }: { web?: boolean }) {
  return web ? <WebCallback /> : <NativeCallback />;
}

function NativeCallback() {
  const router = useRouter();
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);
  return <Screen title="로그인 확인"><StatusMessage>로그인을 확인하고 있어요…</StatusMessage></Screen>;
}

function WebCallback() {
  const { session, loading } = useAuth();
  const router = useRouter();
  const [link] = useState(() => (typeof window !== 'undefined' ? window.location.href : ''));
  if (loading) return <Screen title="로그인 확인"><StatusMessage>로그인을 확인하고 있어요…</StatusMessage></Screen>;
  const callback = parseOAuthCallback(link);
  const next = link && new URL(link).searchParams.get('next') === 'settings' ? '/settings' : '/';
  if (session && callback.kind !== 'error') return <Redirect href={next} />;
  const message = callback.kind === 'error'
    ? callback.cancelled ? '로그인을 취소했어요.' : socialErrorMessage(new SocialAuthError(callback.code))
    : '로그인 정보를 확인하지 못했어요. 다시 시도해 주세요.';
  return <Screen title="로그인 확인"><Card>
    <Body>{message}</Body>
    <Button label={session ? '계속하기' : '로그인 화면으로'} onPress={() => router.replace(session ? next : '/start')} />
  </Card></Screen>;
}
