import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { profileErrorMessage, updateMyProfile, validateNickname } from '@/features/profile/profile';
import { useCommand } from '@/shared/commands';
import { Body, Button, Card, Field, Screen } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import { AgreeAll, Agreement, PrivacyNotice, privacyLabel, termsLabel } from './Agreement';
import { authErrorMessage, signOutOfDevice } from './auth';
import { useAuth } from './AuthProvider';
import { consentKey, needsSignupConsent, providerNickname } from './socialAuth';

/** The nickname first, then the agreement time, so a retry after a failed second step repeats only harmless work. */
export async function completeSocialSignup(nickname: string): Promise<void> {
  await updateMyProfile(nickname);
  if (!supabase) throw new Error('Supabase is not configured');
  const { error } = await supabase.auth.updateUser({ data: { [consentKey]: new Date().toISOString() } });
  if (error) throw Object.assign(error, { step: 'consent' });
}

/**
 * COM-001 for an account made by a social login: the nickname and the two agreements the email form asks for.
 * It covers the whole app until done, but leaves the screens below mounted (an invite in progress keeps its token).
 */
export function SignupConsentGate() {
  const { session } = useAuth();
  const user = session?.user;
  if (!user || !needsSignupConsent(user)) return null;
  return <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
    <SignupConsentScreen key={user.id} user={user} />
  </View>;
}

function SignupConsentScreen({ user }: { user: User }) {
  const [nickname, setNickname] = useState(() => providerNickname(user));
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [nicknameError, setNicknameError] = useState<string | undefined>();
  const [error, setError] = useState('');
  const [busy, run] = useCommand();

  const finish = () => run(async () => {
    setError('');
    const invalid = validateNickname(nickname);
    setNicknameError(invalid);
    if (invalid) return;
    if (!terms || !privacy) return setError('이용약관과 개인정보 수집·이용에 모두 동의해 주세요.');
    try {
      await completeSocialSignup(nickname);
    } catch (failure) {
      setError((failure as { step?: string }).step === 'consent' ? authErrorMessage(failure) : profileErrorMessage(failure));
    }
  });
  // Not agreeing leaves the app: the account stays, and the next sign-in asks again.
  const leave = () => run(async () => {
    setError('');
    try {
      await signOutOfDevice();
    } catch (failure) {
      setError(authErrorMessage(failure));
    }
  });

  return <Screen title="가입 마무리"><Card>
    <Body>처음 로그인했어요. 가족에게 보일 닉네임을 정하고 약관에 동의하면 시작할 수 있어요.</Body>
    <Field label="닉네임" value={nickname} onChangeText={setNickname} maxLength={60} error={nicknameError} />
    <AgreeAll checked={[terms, privacy]} onChange={(all) => { setTerms(all); setPrivacy(all); }} />
    <Agreement checked={terms} label={termsLabel} onToggle={() => setTerms(!terms)} />
    <PrivacyNotice method="social" />
    <Agreement checked={privacy} label={privacyLabel} onToggle={() => setPrivacy(!privacy)} />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Button label={busy ? '처리 중…' : '시작하기'} disabled={busy} onPress={finish} />
    <Button variant="outline" label="다른 계정으로 로그인" disabled={busy} onPress={leave} />
  </Card></Screen>;
}
