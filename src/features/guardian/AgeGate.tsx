import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePathname } from 'expo-router';
import { authErrorMessage, signOutOfDevice } from '@/features/auth/auth';
import { useAuth } from '@/features/auth/AuthProvider';
import { needsSignupConsent } from '@/features/auth/socialAuth';
import { createHouseholdRequestId, joinHousehold } from '@/features/household/household';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { inviteJoinErrorMessage, isFinalInviteError, parseInviteInput } from '@/features/household/inviteLinks';
import { requestFor, useCommand, type PendingRequest } from '@/shared/commands';
import { Body, Button, Card, ChoiceGroup, Field, Heading, Screen } from '@/shared/ui/components';
import { householdMoment } from '@/shared/dates';
import { colors } from '@/shared/ui/theme';
import {
  ageChoices, ageStep, getMyAgeGroup, guardianConsentWaitDays, guardianErrorMessage, setMyAgeGroup, type AgeAnswer, type AgeGroup,
} from './guardian';

export type AgeApi = {
  get: () => Promise<AgeAnswer | null>;
  set: (ageGroup: AgeGroup) => Promise<AgeAnswer>;
  join: (input: string, requestId: string) => Promise<{ household_id: string }>;
  signOut: () => Promise<unknown>;
};
const defaultApi: AgeApi = { get: getMyAgeGroup, set: setMyAgeGroup, join: joinHousehold, signOut: signOutOfDevice };

/**
 * S18-L: after the sign-up agreements, every account says once whether it is under 14. An account under 14 without a
 * guardian's consent sees the wait over the whole app: it can enter the 아이 초대 its guardian made, or sign out. An
 * invite link it opens (/invite) is left visible, since that screen joins the same way. Nothing shows when the server
 * has no S18-L yet or the check fails: the server refuses what a child without consent may not do either way.
 * Without consent the account is deleted 7 days after the answer (S18-L-C): both screens say so, the wait with the date.
 * Choosing 'under 14' asks once more before saving, since the answer cannot be changed and the two choices sit side by side.
 */
export function AgeGate({ api = defaultApi }: { api?: AgeApi }) {
  const { session } = useAuth();
  const user = session?.user;
  if (!user || needsSignupConsent(user)) return null;
  return <AgeCheck key={user.id} api={api} />;
}

function AgeCheck({ api }: { api: AgeApi }) {
  const pathname = usePathname();
  const { refresh, revision } = useHousehold();
  const [answer, setAnswer] = useState<AgeAnswer | null>(null);

  // Read again whenever the household list is reloaded: joining through a 아이 초대 (here or on /invite) reloads it.
  useEffect(() => {
    let active = true;
    api.get().then((next) => { if (active) setAnswer(next); }, () => undefined);
    return () => { active = false; };
  }, [api, revision]);

  const step = ageStep(answer);
  if (step === 'open' || (step === 'wait' && pathname.startsWith('/invite'))) return null;
  return <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
    {step === 'ask' ? <AskAge api={api} onAnswer={setAnswer} />
      : <WaitForGuardian api={api} deleteAfter={answer?.delete_after ?? null} onJoined={async (householdId) => {
        await refresh(householdId).catch(() => false);
        setAnswer(await api.get().catch(() => answer));
      }} />}
  </View>;
}

function useLeave(api: AgeApi, setError: (message: string) => void) {
  return async () => {
    setError('');
    try {
      await api.signOut();
    } catch (failure) {
      setError(authErrorMessage(failure));
    }
  };
}

function AskAge({ api, onAnswer }: { api: AgeApi; onAnswer: (answer: AgeAnswer) => void }) {
  const [choice, setChoice] = useState<AgeGroup | ''>('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const leave = useLeave(api, setError);

  const save = (confirmed: boolean) => run(async () => {
    setError('');
    if (!choice) return setError('만 14세 이상인지 미만인지 골라 주세요.');
    if (choice === 'UNDER_14' && !confirmed) return setConfirming(true);
    try {
      onAnswer(await api.set(choice));
    } catch (failure) {
      setError(guardianErrorMessage(failure));
    }
  });
  const chooseAgain = () => {
    setError('');
    setChoice('');
    setConfirming(false);
  };

  if (confirming) return <Screen title="나이 확인"><Card>
    <Heading>만 14세 미만이 맞나요?</Heading>
    <Body>{`만 14세 미만이면 보호자(법정대리인)가 동의해야 집모리를 쓸 수 있어요. ${guardianConsentWaitDays}일 안에 동의가 없으면 계정과 기록이 지워지고, 이 답은 나중에 바꿀 수 없어요.`}</Body>
    <Body>만 14세 이상이라면 다시 골라 주세요.</Body>
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Button label={busy ? '저장하는 중…' : '네, 만 14세 미만이에요'} disabled={busy} onPress={() => void save(true)} />
    <Button variant="outline" label="다시 고를게요" disabled={busy} onPress={chooseAgain} />
  </Card></Screen>;

  return <Screen title="나이 확인"><Card>
    <Body>집모리는 가족이 함께 쓰는 앱이에요. 만 14세 미만은 보호자(법정대리인)의 동의를 받아야 쓸 수 있어서, 처음 한 번 나이를 확인해요.</Body>
    <ChoiceGroup label="만 나이" options={ageChoices} value={choice} onChange={setChoice} disabled={busy} />
    <Body>한 번 정하면 바꿀 수 없어요. 정확하게 골라 주세요.</Body>
    <Body>{`만 14세 미만이면 답한 뒤 ${guardianConsentWaitDays}일 안에 보호자 동의를 받아야 해요. 그때까지 동의가 없으면 계정과 기록이 지워져요.`}</Body>
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Button label={busy ? '저장하는 중…' : '확인'} disabled={busy} onPress={() => void save(false)} />
    <Button variant="outline" label="로그아웃" disabled={busy} onPress={() => void run(leave)} />
  </Card></Screen>;
}

function WaitForGuardian({ api, deleteAfter, onJoined }: {
  api: AgeApi; deleteAfter: string | null; onJoined: (householdId: string) => Promise<void>;
}) {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const leave = useLeave(api, setError);

  const join = () => run(async () => {
    setError('');
    const normalized = parseInviteInput(input);
    if (!normalized) return setError('아이 초대 링크 또는 8자리 코드를 확인해 주세요.');
    try {
      const result = await api.join(normalized, requestFor(pending, normalized, createHouseholdRequestId));
      pending.current = null;
      await onJoined(result.household_id);
    } catch (failure) {
      if (isFinalInviteError(failure)) pending.current = null;
      setError(inviteJoinErrorMessage(failure));
    }
  });

  return <Screen title="보호자 동의가 필요해요"><Card>
    <Body>만 14세 미만은 보호자(법정대리인)가 동의해야 집모리를 쓸 수 있어요.</Body>
    {!!deleteAfter && <Body>{`${householdMoment(deleteAfter)}까지 보호자가 동의하지 않으면 계정과 기록이 지워져요.`}</Body>}
    <Body>{"보호자에게 이렇게 부탁해 주세요. 집모리 가족 탭에서 '아이 초대 만들기'를 누르고, 안내를 읽고 동의한 뒤 초대 링크나 코드를 알려 주면 돼요. 보호자가 가족 공간의 관리자여야 만들 수 있어요."}</Body>
    <Field label="아이 초대 링크 또는 코드" value={input} onChangeText={setInput} autoCapitalize="characters" />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    <Button label={busy ? '참여하는 중…' : '참여하기'} disabled={busy} onPress={() => void join()} />
    <Button variant="outline" label="로그아웃" disabled={busy} onPress={() => void run(leave)} />
  </Card></Screen>;
}
