import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { Body, Button, Card, Screen, StatusMessage } from '@/shared/ui/components';
import { PasswordField } from '@/shared/ui/PasswordField';
import { AuthScreen } from './AuthScreen';
import { useAuth } from './AuthProvider';
import { closeRecoverySession, openRecoverySession, recoveryErrorMessage, recoverySessionInvalid, passwordRule, saveRecoveredPassword, validateNewPassword } from './auth';
import type { RecoveryCallback } from './recoveryLinks';

const savedNotice = '비밀번호를 변경했어요. 새 비밀번호로 다시 로그인해 주세요.';
const loginPreparationError = '비밀번호는 변경됐지만 로그인 준비를 마치지 못했어요. 다시 시도해 주세요.';

export function ResetPasswordScreen({ callback, onClose }: { callback: RecoveryCallback; onClose: () => void }) {
  const { session, loading, configured } = useAuth();
  const [status, setStatus] = useState<'opening' | 'ready' | 'invalid' | 'saved'>(callback.kind === 'invalid' ? 'invalid' : 'opening');
  const [userId, setUserId] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'reset' | null>(null);
  const command = useRef(false);
  const mounted = useRef(true);
  const account = useRef(session?.user.id);
  useEffect(() => { account.current = session?.user.id; }, [session?.user.id]);
  // One exchange per mounted link, including effect replays.
  const opening = useRef<Promise<string> | null>(null);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    if (callback.kind !== 'invalid') {
      opening.current ??= openRecoverySession(callback);
      void opening.current.then((id) => {
        if (active) { setUserId(id); setStatus('ready'); }
      }).catch((nextError) => {
        if (active) { setError(recoveryErrorMessage(nextError, true)); setStatus('invalid'); }
      });
    }
    return () => { active = false; mounted.current = false; };
  }, [callback]);

  const changed = status === 'ready' && !loading && session?.user.id !== userId;
  if (changed) { setPassword(''); setConfirmation(''); setError(''); setStatus('invalid'); }

  const finishRecovery = async (id: string) => {
    await closeRecoverySession(id);
    if (mounted.current) setAuthMode('login');
  };

  const retryLogin = async () => {
    if (command.current || !userId) return;
    command.current = true; setBusy(true); setError('');
    try { await finishRecovery(userId); }
    catch { if (mounted.current) setError(loginPreparationError); }
    finally { command.current = false; if (mounted.current) setBusy(false); }
  };

  const submit = async () => {
    if (command.current || status !== 'ready' || changed || !userId) return;
    setError('');
    const rule = validateNewPassword(password);
    if (rule) return setError(rule);
    if (password !== confirmation) return setError('두 비밀번호가 같지 않아요. 다시 확인해 주세요.');
    command.current = true;
    setBusy(true);
    let saved = false;
    try {
      await saveRecoveredPassword(password, userId);
      if (!mounted.current || account.current !== userId) return;
      saved = true;
      setPassword(''); setConfirmation(''); setStatus('saved');
      await finishRecovery(userId);
    } catch (nextError) {
      if (mounted.current && saved) setError(loginPreparationError);
      else if (mounted.current && account.current === userId) {
        setError(recoveryErrorMessage(nextError));
        if (recoverySessionInvalid(nextError)) { setPassword(''); setConfirmation(''); setStatus('invalid'); }
      }
    } finally {
      command.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  if (authMode) return <AuthScreen initialMode={authMode} onAuthenticated={onClose} notice={authMode === 'reset' ? '가입한 이메일로 새 복구 링크를 요청해 주세요.' : status === 'saved' ? savedNotice : undefined} />;
  return <Screen title="새 비밀번호 설정"><Card>
    {status === 'opening' && <StatusMessage>복구 링크를 확인하고 있어요.</StatusMessage>}
    {status === 'saved' && <>
      <StatusMessage>{savedNotice}</StatusMessage>
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      <Button label={busy ? '로그인 준비 중…' : '로그인 화면으로'} onPress={() => void retryLogin()} disabled={busy} />
    </>}
    {(status === 'invalid' || changed) && <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error || '복구 링크가 만료됐거나 세션이 바뀌었어요. 재설정 메일을 다시 요청해 주세요.'}</Text>
      <Button label="재설정 메일 다시 요청" onPress={() => setAuthMode('reset')} />
    </>}
    {status === 'ready' && !changed && <>
      <Body>{`새 비밀번호를 두 번 입력해 주세요. ${passwordRule}`}</Body>
      <PasswordField label="새 비밀번호" value={password} onChangeText={setPassword} autoComplete="new-password" editable={!busy} />
      <PasswordField label="새 비밀번호 확인" value={confirmation} onChangeText={setConfirmation} autoComplete="new-password" editable={!busy} />
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
      <Button label={busy ? '저장 중…' : '비밀번호 저장'} onPress={() => void submit()} disabled={busy || loading || !configured} />
    </>}
    {status !== 'saved' && <Button label="로그인 화면으로" onPress={() => { setPassword(''); setConfirmation(''); setAuthMode('login'); }} disabled={busy || status === 'opening'} />}
  </Card></Screen>;
}
