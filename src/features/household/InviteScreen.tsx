import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { AuthScreen } from '@/features/auth/AuthScreen';
import { Body, Button, Card, Feedback, Heading, Screen } from '@/shared/ui/components';
import { createHouseholdRequestId, joinHousehold } from './household';
import { inviteJoinErrorMessage, isFinalInviteError } from './inviteLinks';
import { useHousehold } from './HouseholdProvider';

type InviteScreenProps = { token: string | null; onClose: () => void; onJoined: (householdId: string) => void };

export function InviteScreen(props: InviteScreenProps) {
  const { session, loading } = useAuth();
  if (!props.token) return <Screen title="가족 초대"><Card>
    <Body>초대 링크를 확인할 수 없어요. 관리자에게 받은 링크를 다시 열어 주세요.</Body>
    <Button label="시작 화면으로" onPress={props.onClose} />
  </Card></Screen>;
  if (loading && !session) return <Screen title="가족 초대"><Feedback state="loading" /></Screen>;
  if (!session) return <AuthScreen notice="가족 초대를 받았어요. 로그인하거나 가입한 뒤 참여를 확인해 주세요. 이 화면을 닫았다면 초대 링크를 다시 열어 주세요." onCancel={props.onClose} />;
  return <InviteConfirmation key={`${session.user.id}:${props.token}`} {...props} token={props.token} />;
}

function InviteConfirmation({ token, onClose, onJoined }: InviteScreenProps & { token: string }) {
  const { configured } = useAuth();
  const { refresh } = useHousehold();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [terminal, setTerminal] = useState(false);
  const requestId = useRef<string | null>(null);
  const inFlight = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const join = async () => {
    if (inFlight.current || terminal || !configured) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      requestId.current ??= createHouseholdRequestId();
      const result = await joinHousehold(token, requestId.current);
      if (!active.current) return;
      const verified = await refresh(result.household_id);
      if (!active.current) return;
      if (verified) onJoined(result.household_id);
      else setError('참여 요청은 처리됐지만 가족 공간을 확인하지 못했어요. 같은 요청으로 다시 확인해 주세요.');
    } catch (nextError) {
      if (active.current) { setError(inviteJoinErrorMessage(nextError)); setTerminal(isFinalInviteError(nextError)); }
    } finally {
      inFlight.current = false;
      if (active.current) setBusy(false);
    }
  };

  return <Screen title="가족 초대"><Card>
    <Heading>가족 공간에 참여할까요?</Heading>
    <Body>참여하면 가족이 공유한 생활 정보를 볼 수 있어요. 초대의 만료·사용·취소 여부는 참여할 때 확인해요.</Body>
    {!terminal && <Button label={busy ? '참여하는 중…' : error ? '같은 요청으로 다시 확인' : '가족 공간 참여하기'} disabled={busy || !configured} onPress={() => void join()} />}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Button label="초대 닫기" disabled={busy} onPress={onClose} />
  </Card></Screen>;
}
