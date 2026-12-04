import { useEffect, useState } from 'react';
import * as Linking from 'expo-linking';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { ResetPasswordScreen } from '@/features/auth/ResetPasswordScreen';
import { Screen, StatusMessage } from '@/shared/ui/components';
import { clearRecoveryBrowserUrl, hasRecoveryParams, hasRecoveryUrlParams, isRecoveryUrl, parseRecoveryParams, parseRecoveryUrl, sameRecoveryCallback, type RecoveryCallback, type RecoveryParams } from '@/features/auth/recoveryLinks';

export default function ResetPasswordRoute() {
  const params = useLocalSearchParams<RecoveryParams>();
  const navigation = useNavigation();
  const router = useRouter();
  const url = Linking.useURL();
  const [initialUrl, setInitialUrl] = useState<string | null | undefined>(() => typeof window !== 'undefined' ? window.location?.href : undefined);
  const [seenUrl, setSeenUrl] = useState(url ?? initialUrl);
  const paramsSignature = JSON.stringify(params);
  const [seenParams, setSeenParams] = useState(paramsSignature);
  const [link, setLink] = useState(() => ({
    callback: initialUrl && isRecoveryUrl(initialUrl) ? parseRecoveryUrl(initialUrl)
      : url && isRecoveryUrl(url) ? parseRecoveryUrl(url)
      : hasRecoveryParams(params) ? parseRecoveryParams(params) : { kind: 'invalid' } as RecoveryCallback,
    revision: 0,
  }));
  let incoming: RecoveryCallback | null = null;
  if (paramsSignature !== seenParams) {
    setSeenParams(paramsSignature);
    if (hasRecoveryParams(params)) incoming = parseRecoveryParams(params);
  }
  const candidateUrl = url ?? initialUrl;
  if (candidateUrl !== seenUrl) {
    setSeenUrl(candidateUrl);
    // Web Linking reports location.href on window messages, even after our own URL cleanup.
    // Keep the captured link for these empty notifications; explicit errors still replace it.
    if (candidateUrl && hasRecoveryUrlParams(candidateUrl)) incoming = parseRecoveryUrl(candidateUrl);
  }
  if (incoming && !sameRecoveryCallback(link.callback, incoming)) setLink({ callback: incoming, revision: link.revision + 1 });

  useEffect(() => {
    if (initialUrl !== undefined) return;
    let active = true;
    void Promise.resolve(Linking.getInitialURL()).then((value) => { if (active) setInitialUrl(value ?? null); }).catch(() => { if (active) setInitialUrl(null); });
    return () => { active = false; };
  }, [initialUrl]);

  useEffect(() => {
    if (hasRecoveryParams(params)) navigation.replaceParams(undefined);
    clearRecoveryBrowserUrl();
  }, [params, navigation, url]);

  // Inspect the complete cold URL before allowing any credential exchange.
  if (initialUrl === undefined && !url) return <Screen title="새 비밀번호 설정"><StatusMessage>복구 링크를 확인하고 있어요.</StatusMessage></Screen>;
  return <ResetPasswordScreen key={link.revision} callback={link.callback} onClose={() => router.replace('/start')} />;
}
