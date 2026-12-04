import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Card, Field, Screen, Body, StatusMessage } from '@/shared/ui/components';
import { PasswordField } from '@/shared/ui/PasswordField';
import { authErrorMessage, sendPasswordReset, signIn, signUp } from './auth';
import { useAuth } from './AuthProvider';

type Mode = 'login' | 'signup' | 'reset';

export function AuthScreen({ notice, onCancel, onAuthenticated, initialMode = 'login' }: { notice?: string; onCancel?: () => void; initialMode?: Mode; onAuthenticated?: () => void } = {}) {
  const { configured } = useAuth();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const changeMode = (next: Mode) => {
    setMode(next); setError(''); setMessage('');
  };

  const submit = async () => {
    setError(''); setMessage('');
    if (!email.trim() || !email.includes('@')) return setError('이메일을 확인해 주세요.');
    if (mode !== 'reset' && password.length < 6) return setError('비밀번호는 6자 이상 입력해 주세요.');
    if (mode === 'signup' && (!displayName.trim() || !accepted)) return setError('이름과 약관 동의를 확인해 주세요.');
    setBusy(true);
    try {
      if (mode === 'login') { const result = await signIn(email, password); if (result.error) throw result.error; onAuthenticated?.(); }
      if (mode === 'signup') { const result = await signUp(email, password, displayName); if (result.error) throw result.error; setMessage('가입 확인 메일을 보냈어요. 메일의 링크를 열어 주세요.'); }
      if (mode === 'reset') { const result = await sendPasswordReset(email); if (result.error) throw result.error; setMessage('비밀번호 재설정 메일을 보냈어요.'); }
    } catch (nextError) { setError(authErrorMessage(nextError)); } finally { setBusy(false); }
  };

  return <Screen title="집모리 시작하기"><Card>
    {!!notice && <Body>{notice}</Body>}
    <Body>{mode === 'login' ? '가족 공간에 로그인해요.' : mode === 'signup' ? '이메일로 새 계정을 만들어요.' : '가입한 이메일로 재설정 링크를 보내요.'}</Body>
    {!configured && <Text accessibilityRole="alert">{`개발 환경 설정이 필요해요. .env의 Supabase 값을 넣어 주세요.`}</Text>}
    {mode === 'signup' && <Field label="이름" value={displayName} onChangeText={setDisplayName} />}
    <Field label="이메일" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" error={error && !email ? error : undefined} />
    {mode !== 'reset' && <PasswordField key={mode} label="비밀번호" value={password} onChangeText={setPassword} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} />}
    {mode === 'signup' && <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: accepted }} onPress={() => setAccepted(!accepted)}><Text>{accepted ? '✓ ' : '○ '}서비스 이용약관에 동의해요.</Text></Pressable>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {!!message && <StatusMessage>{message}</StatusMessage>}
    <Button label={busy ? '처리 중…' : mode === 'login' ? '로그인' : mode === 'signup' ? '가입하기' : '재설정 메일 보내기'} onPress={() => void submit()} disabled={busy || !configured} />
    {onCancel && <Button label="초대 닫기" onPress={onCancel} disabled={busy} />}
    <View><Pressable accessibilityRole="button" disabled={busy} onPress={() => changeMode(mode === 'login' ? 'signup' : 'login')}><Text>{mode === 'login' ? '처음 오셨나요? 가입하기' : '이미 계정이 있나요? 로그인'}</Text></Pressable>
    <Pressable accessibilityRole="button" disabled={busy} onPress={() => changeMode('reset')}><Text>비밀번호를 잊으셨나요?</Text></Pressable></View>
  </Card></Screen>;
}
