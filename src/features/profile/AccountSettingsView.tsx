import { useState } from 'react';
import { Text } from 'react-native';
import Constants from 'expo-constants';
import { openBrowserAsync } from 'expo-web-browser';
import type { Session } from '@supabase/supabase-js';
import type { SocialProvider } from '@/features/auth/socialAuth';
import { authErrorMessage, sendPasswordReset, signOutOfDevice } from '@/features/auth/auth';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { useCommand } from '@/shared/commands';
import { Body, Button, Card, Heading, StatusMessage } from '@/shared/ui/components';
import { LoginMethods, type LoginMethodsApi } from './LoginMethods';
import { policyLinks } from './profile';

type Props = {
  session: Session;
  onProfile: () => void;
  onNotifications: () => void;
  /** S24-E: the colors of the calendar's dots. */
  onCalendarColors: () => void;
  /** SET003_BTN_Household → FAM-002 (the family tab) */
  onHousehold: () => void;
  /** SET003_BTN_Withdraw (S18-D): the withdrawal screen. */
  onWithdraw?: () => void;
  /** S21-P: the open-source notices of the packages the app ships. */
  onOpenSource?: () => void;
  openUrl?: (url: string) => Promise<unknown>;
  links?: { terms: string | null; privacy: string | null };
  appVersion?: string;
  /** S18-C login methods card; defaults to this build's providers and Supabase Auth. */
  socialProviders?: SocialProvider[];
  loginMethodsApi?: LoginMethodsApi;
};
type Confirm = 'password' | 'logout' | null;

// SET003_BTN_Terms·Privacy (웹뷰): an in-app browser sheet over the app, closed to come back here.
const openPolicyPage = (url: string) => openBrowserAsync(url);

/** SET-003: app and account details, policy pages, password reset, sign-out and withdrawal. */
export function AccountSettingsView({
  session, onProfile, onNotifications, onCalendarColors, onHousehold, onWithdraw, onOpenSource, openUrl = openPolicyPage, links = policyLinks(),
  appVersion = Constants.expoConfig?.version ?? '확인할 수 없음', socialProviders, loginMethodsApi,
}: Props) {
  const { selected } = useHousehold();
  const email = session.user.email ?? '';
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const begin = () => { setNotice(''); setError(''); };

  const open = (url: string | null, name: string) => {
    begin();
    if (!url) {
      setError(`${name} 문서가 아직 준비되지 않았어요.`);
      return;
    }
    void openUrl(url).catch(() => setError(`${name} 문서를 열지 못했어요. 잠시 후 다시 시도해 주세요.`));
  };
  // SET003_BTN_ChangePassword: proving it is you is opening the reset link sent to this account's email (S04-B).
  const resetPassword = () => run(async () => {
    begin();
    try {
      const { error: failure } = await sendPasswordReset(email);
      if (failure) throw failure;
      setConfirm(null);
      setNotice('비밀번호 재설정 메일을 보냈어요. 메일의 링크에서 새 비밀번호를 정해 주세요.');
    } catch (failure) {
      setError(authErrorMessage(failure));
    }
  });
  // SET003_BTN_Logout: this device stops receiving pushes first, then the session ends here (COM-001 follows).
  const logOut = () => run(async () => {
    begin();
    try {
      await signOutOfDevice();
    } catch (failure) {
      setError(authErrorMessage(failure));
    }
  });

  return <>
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Card>
      <Heading>계정</Heading>
      <Body>{`계정 이메일: ${email || '없음'}`}</Body>
      <Body>{`가족 공간: ${selected?.name ?? '사용 중인 가족 공간 없음'}`}</Body>
      <Body>{`앱 버전: ${appVersion}`}</Body>
      <Button variant="outline" label="프로필" onPress={onProfile} />
      <Button variant="outline" label="알림 설정" onPress={onNotifications} />
      <Button variant="outline" label="달력 점 색" onPress={onCalendarColors} />
      <Button variant="outline" label="가족 설정" onPress={onHousehold} />
    </Card>
    <LoginMethods providers={socialProviders} api={loginMethodsApi} />
    <Card>
      <Heading>보안</Heading>
      {confirm === 'password' ? <>
        <Body>{`${email}로 비밀번호 재설정 메일을 보낼까요? 메일의 링크를 열어야 새 비밀번호를 정할 수 있어요.`}</Body>
        <Button label="재설정 메일 보내기" disabled={busy || !email} onPress={resetPassword} />
        <Button variant="outline" label="취소" disabled={busy} onPress={() => setConfirm(null)} />
      </> : <Button variant="outline" label="비밀번호 변경" disabled={busy || !email} onPress={() => { begin(); setConfirm('password'); }} />}
    </Card>
    <Card>
      <Heading>약관과 정책</Heading>
      <Button variant="outline" label="이용약관" onPress={() => open(links.terms, '이용약관')} />
      <Button variant="outline" label="개인정보 처리방침" onPress={() => open(links.privacy, '개인정보 처리방침')} />
      {onOpenSource && <Button variant="outline" label="오픈소스 라이선스" onPress={() => { begin(); onOpenSource(); }} />}
    </Card>
    <Card>
      {confirm === 'logout' ? <>
        <Body>이 기기에서 로그아웃할까요? 이 기기로 오던 푸시 알림도 멈춰요. 다른 기기는 그대로예요.</Body>
        <Button label="로그아웃" disabled={busy} onPress={logOut} />
        <Button variant="outline" label="취소" disabled={busy} onPress={() => setConfirm(null)} />
      </> : <Button variant="outline" label="로그아웃" disabled={busy} onPress={() => { begin(); setConfirm('logout'); }} />}
      {onWithdraw && <Button variant="danger" label="탈퇴" disabled={busy} onPress={onWithdraw} />}
    </Card>
  </>;
}
