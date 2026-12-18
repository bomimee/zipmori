import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Card, Field, Screen, Body, Heading, StatusMessage } from '@/shared/ui/components';
import { PasswordField } from '@/shared/ui/PasswordField';
import { validateNickname } from '@/features/profile/profile';
import { authErrorMessage, emailMaxLength, passwordRule, sendPasswordReset, signIn, signUp, validateEmail, validateNewPassword } from './auth';
import { useAuth } from './AuthProvider';
import { AgreeAll, Agreement, PrivacyNotice, privacyLabel, termsLabel } from './Agreement';
import { enabledSocialProviders, signInWithSocial, socialErrorMessage, socialProviders, type SocialDeps, type SocialProvider } from './socialAuth';

const linkStyle = { minHeight: 48, justifyContent: 'center' } as const;

type Mode = 'login' | 'signup' | 'reset';
/** A field rule names its field, so the message shows (and is announced) once, under that field. */
type Problem = { field?: 'nickname' | 'email' | 'password' | 'confirmation'; text: string };

type Props = {
  notice?: string;
  onCancel?: () => void;
  initialMode?: Mode;
  onAuthenticated?: () => void;
  /** COM001_BTN_Social: the providers switched on for this build (EXPO_PUBLIC_AUTH_PROVIDERS). */
  providers?: SocialProvider[];
  socialDeps?: SocialDeps;
};

export function AuthScreen({ notice, onCancel, onAuthenticated, initialMode = 'login', providers = enabledSocialProviders(), socialDeps }: Props = {}) {
  const { configured } = useAuth();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [error, setError] = useState<Problem | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const changeMode = (next: Mode) => {
    setMode(next); setError(null); setMessage('');
  };

  // COM001 field rules: sign-up checks every original rule; login only needs a password to try.
  const problem = (): Problem | undefined => {
    const at = (field: Problem['field'], text: string | undefined) => (text ? { field, text } : undefined);
    if (mode !== 'signup') return at('email', validateEmail(email)) ?? at('password', mode === 'login' && !password ? '비밀번호를 입력해 주세요.' : undefined);
    return at('nickname', validateNickname(displayName)) ?? at('email', validateEmail(email)) ?? at('password', validateNewPassword(password))
      ?? at('confirmation', password !== confirmation ? '두 비밀번호가 같지 않아요. 다시 확인해 주세요.' : undefined)
      ?? at(undefined, !terms || !privacy ? '이용약관과 개인정보 수집·이용에 모두 동의해 주세요.' : undefined);
  };
  const errorAt = (field: Problem['field']) => (error && error.field === field ? error.text : undefined);

  const submit = async () => {
    setError(null); setMessage('');
    const found = problem();
    if (found) return setError(found);
    setBusy(true);
    try {
      if (mode === 'login') { const result = await signIn(email, password); if (result.error) throw result.error; onAuthenticated?.(); }
      if (mode === 'signup') { const result = await signUp(email, password, displayName); if (result.error) throw result.error; setMessage('가입 확인 메일을 보냈어요. 메일의 링크를 열어 주세요.'); }
      if (mode === 'reset') { const result = await sendPasswordReset(email); if (result.error) throw result.error; setMessage('비밀번호 재설정 메일을 보냈어요.'); }
    } catch (nextError) { setError({ text: authErrorMessage(nextError) }); } finally { setBusy(false); }
  };

  // COM001_BTN_Social: the provider's page opens over the app. A first sign-in makes a new account, which then
  // owes a nickname and the two agreements (SignupConsentGate).
  const continueWith = async (provider: SocialProvider) => {
    setError(null); setMessage('');
    setBusy(true);
    try {
      const result = await signInWithSocial(provider, socialDeps);
      if (result === 'done') onAuthenticated?.();
      if (result === 'cancelled') setMessage(`${socialProviders[provider].name} 로그인을 취소했어요.`);
    } catch (nextError) { setError({ text: socialErrorMessage(nextError) }); } finally { setBusy(false); }
  };
  const social = configured && mode !== 'reset' && providers.length > 0;

  return <Screen title="집모리 시작하기"><Card>
    {!!notice && <Body>{notice}</Body>}
    <Body>{mode === 'login' ? '가족 공간에 로그인해요.' : mode === 'signup' ? '이메일로 새 계정을 만들어요.' : '가입한 이메일로 재설정 링크를 보내요.'}</Body>
    {!configured && <Text accessibilityRole="alert">{`개발 환경 설정이 필요해요. .env의 Supabase 값을 넣어 주세요.`}</Text>}
    {mode === 'signup' && <Field label="닉네임" value={displayName} onChangeText={setDisplayName} error={errorAt('nickname')} />}
    <Field label="이메일" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" maxLength={emailMaxLength} error={errorAt('email')} />
    {mode !== 'reset' && <PasswordField key={mode} label="비밀번호" value={password} onChangeText={setPassword} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} error={errorAt('password')} />}
    {mode === 'signup' && <>
      <Body>{passwordRule}</Body>
      <PasswordField label="비밀번호 확인" value={confirmation} onChangeText={setConfirmation} autoComplete="new-password" error={errorAt('confirmation')} />
      <AgreeAll checked={[terms, privacy]} onChange={(all) => { setTerms(all); setPrivacy(all); }} />
      <Agreement checked={terms} label={termsLabel} onToggle={() => setTerms(!terms)} />
      <PrivacyNotice method="email" />
      <Agreement checked={privacy} label={privacyLabel} onToggle={() => setPrivacy(!privacy)} />
    </>}
    {!!error && !error.field && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error.text}</Text>}
    {!!message && <StatusMessage>{message}</StatusMessage>}
    <Button label={busy ? '처리 중…' : mode === 'login' ? '로그인' : mode === 'signup' ? '가입하기' : '재설정 메일 보내기'} onPress={() => void submit()} disabled={busy || !configured} />
    {social && <View>
      <Heading>다른 방법으로 계속하기</Heading>
      {providers.map((provider) => <Button key={provider} variant="outline" label={`${socialProviders[provider].name}로 계속하기`} disabled={busy} onPress={() => void continueWith(provider)} />)}
      <Body>처음 쓰는 방법이면 새 계정이 만들어져요. 이메일 계정에 붙이려면 이메일로 로그인한 뒤 계정 설정에서 연결해 주세요.</Body>
    </View>}
    {onCancel && <Button label="초대 닫기" onPress={onCancel} disabled={busy} />}
    {/* S21-I: 48 tall like every other button; the text alone was a 20px target. */}
    <View><Pressable accessibilityRole="button" disabled={busy} style={linkStyle} onPress={() => changeMode(mode === 'login' ? 'signup' : 'login')}><Text>{mode === 'login' ? '처음 오셨나요? 가입하기' : '이미 계정이 있나요? 로그인'}</Text></Pressable>
    <Pressable accessibilityRole="button" disabled={busy} style={linkStyle} onPress={() => changeMode('reset')}><Text>비밀번호를 잊으셨나요?</Text></Pressable></View>
  </Card></Screen>;
}
