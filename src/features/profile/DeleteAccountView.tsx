import { useRef, useState } from 'react';
import { Platform, Text } from 'react-native';
import { randomUUID } from 'expo-crypto';
import type { Session, User } from '@supabase/supabase-js';
import { Agreement } from '@/features/auth/Agreement';
import { signOutEverywhere } from '@/features/auth/auth';
import { leaveAuthNotice } from '@/features/auth/authNotice';
import {
  enabledSocialProviders, linkedSocialProviders, reauthenticateWithSocial, socialProviders, type SocialProvider,
} from '@/features/auth/socialAuth';
import { requestFor, useCommand, type PendingRequest } from '@/shared/commands';
import { errorText } from '@/shared/errors';
import { Body, Button, Card, Field, Heading } from '@/shared/ui/components';
import {
  confirmWithPassword, deletionErrorMessage, deletionWaitDays, requestAccountDeletion, type DeletionRequest,
} from './accountDeletion';

export type DeleteAccountApi = {
  request: (requestId: string) => Promise<DeletionRequest>;
  confirmPassword: (email: string, password: string, userId: string) => Promise<void>;
  confirmSocial: (id: SocialProvider, userId: string) => Promise<'done' | 'cancelled'>;
  signOut: () => Promise<void>;
};
const defaultApi: DeleteAccountApi = {
  request: requestAccountDeletion,
  confirmPassword: confirmWithPassword,
  confirmSocial: (id, userId) => reauthenticateWithSocial(id, userId),
  signOut: signOutEverywhere,
};

export const withdrawnNotice = `탈퇴를 요청했어요. ${deletionWaitDays}일 안에 다시 로그인하면 계정을 복구할 수 있어요.`;
const understoodLabel = '위 내용을 확인했고 탈퇴할게요.';
const newRequestId = () => randomUUID();

const hasPassword = (user: User) => {
  const providers = user.app_metadata?.providers;
  return Array.isArray(providers) ? providers.includes('email') : user.app_metadata?.provider === 'email';
};

type Props = {
  session: Session;
  /** FAM-002, to hand the admin role over first. */
  onHousehold: () => void;
  /** This build's providers (S18-C); only these can sign in again here. */
  providers?: SocialProvider[];
  web?: boolean;
  api?: DeleteAccountApi;
};

/**
 * SET003_BTN_Withdraw (S18-D, D-08): what withdrawing does, a confirmation, then the request. The server asks for a
 * sign-in within 10 minutes; when it does, the person signs in again here (password, or the social login on a phone)
 * and the request is sent again. Afterwards every device is signed out and the sign-in screen says how to restore.
 */
export function DeleteAccountView({ session, onHousehold, providers = enabledSocialProviders(), web = Platform.OS === 'web', api = defaultApi }: Props) {
  const user = session.user;
  const email = user.email ?? '';
  const password = hasPassword(user) && !!email;
  const social = web ? [] : linkedSocialProviders(user).filter((id) => providers.includes(id));
  const [understood, setUnderstood] = useState(false);
  const [reauth, setReauth] = useState(false);
  const [secret, setSecret] = useState('');
  const [handOver, setHandOver] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);

  const send = async () => {
    try {
      await api.request(requestFor(pending, 'withdraw', newRequestId));
    } catch (failure) {
      const reason = errorText(failure);
      if (reason === 'REAUTH_REQUIRED') setReauth(true);
      setHandOver(reason === 'TRANSFER_ADMIN_FIRST');
      setError(deletionErrorMessage(failure));
      return;
    }
    leaveAuthNotice(withdrawnNotice);
    try {
      await api.signOut();
    } catch {
      setError('탈퇴는 요청했지만 이 기기에서 로그아웃하지 못했어요. 네트워크를 확인하고 계정 설정에서 로그아웃해 주세요.');
    }
  };
  const withdraw = () => run(async () => {
    setError('');
    await send();
  });
  const confirmPassword = () => run(async () => {
    setError('');
    if (!secret) return setError('비밀번호를 입력해 주세요.');
    try {
      await api.confirmPassword(email, secret, user.id);
    } catch (failure) {
      return setError(deletionErrorMessage(failure));
    }
    setSecret('');
    await send();
  });
  const confirmSocial = (id: SocialProvider) => run(async () => {
    setError('');
    try {
      if (await api.confirmSocial(id, user.id) === 'cancelled') return setError(`${socialProviders[id].name} 확인을 취소했어요.`);
    } catch (failure) {
      return setError(deletionErrorMessage(failure));
    }
    await send();
  });

  return <>
    <Card>
      <Heading>탈퇴하기 전에 확인해 주세요</Heading>
      <Body>탈퇴하면 바로 모든 가족 공간에서 나가요. 혼자 쓰던 가족 공간은 닫혀요.</Body>
      <Body>{`${deletionWaitDays}일 안에 다시 로그인하면 계정을 복구하고 나갔던 가족 공간으로 돌아갈 수 있어요.`}</Body>
      <Body>{`${deletionWaitDays}일이 지나면 계정과 프로필 사진, 혼자 쓰던 가족 공간의 기록과 사진, 나만 보기 만료일이 지워져요. 되돌릴 수 없어요.`}</Body>
      <Body>가족과 함께 쓴 물건·할 일·완료 기록은 남고, 이름은 &apos;탈퇴한 구성원&apos;으로 보여요. 선택한 가족에게 공개한 만료일도 그 가족에게 계속 보여요.</Body>
      <Body>다른 구성원이 있는 가족 공간의 관리자라면 먼저 관리자를 넘겨 주세요.</Body>
      <Agreement checked={understood} label={understoodLabel} onToggle={() => setUnderstood(!understood)} />
      {!reauth && <Button variant="danger" label={busy ? '처리 중…' : '탈퇴하기'} disabled={busy || !understood} onPress={withdraw} />}
    </Card>
    {reauth && <Card>
      <Heading>본인 확인</Heading>
      <Body>탈퇴하려면 10분 안에 다시 로그인한 기록이 필요해요.</Body>
      {password && <>
        <Field label="비밀번호" value={secret} onChangeText={setSecret} secureTextEntry autoCapitalize="none" autoComplete="current-password" />
        <Button variant="danger" label={busy ? '처리 중…' : '확인하고 탈퇴하기'} disabled={busy || !understood} onPress={confirmPassword} />
      </>}
      {social.map((id) => <Button key={id} variant="outline" label={`${socialProviders[id].name}로 다시 로그인하고 탈퇴하기`}
        disabled={busy || !understood} onPress={() => confirmSocial(id)} />)}
      {!password && !social.length && <Body>
        {web ? '웹에서는 여기서 다시 로그인할 수 없어요. 로그아웃한 뒤 다시 로그인하고 10분 안에 탈퇴해 주세요.'
          : '이 기기에서 확인할 수 있는 로그인 방법이 없어요. 로그아웃한 뒤 다시 로그인하고 10분 안에 탈퇴해 주세요.'}
      </Body>}
    </Card>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {handOver && <Button variant="outline" label="가족 설정에서 관리자 넘기기" onPress={onHousehold} />}
  </>;
}
