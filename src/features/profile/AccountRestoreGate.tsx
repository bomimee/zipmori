import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { useRouter } from 'expo-router';
import { authErrorMessage, signOutOfDevice } from '@/features/auth/auth';
import { useAuth } from '@/features/auth/AuthProvider';
import { useHousehold } from '@/features/household/HouseholdProvider';
import { requestFor, useCommand, type PendingRequest } from '@/shared/commands';
import { householdMoment } from '@/shared/dates';
import { errorText } from '@/shared/errors';
import { Body, Button, Card, Screen } from '@/shared/ui/components';
import { colors } from '@/shared/ui/theme';
import {
  cancelAccountDeletion, deletionErrorMessage, getAccountDeletion, type AccountDeletion, type RestoreResult,
} from './accountDeletion';

export type RestoreApi = {
  get: () => Promise<AccountDeletion | null>;
  cancel: (requestId: string) => Promise<RestoreResult>;
  signOut: () => Promise<unknown>;
};
const defaultApi: RestoreApi = { get: getAccountDeletion, cancel: cancelAccountDeletion, signOut: signOutOfDevice };
const newRequestId = () => randomUUID();

type State =
  | { kind: 'checking' }
  | { kind: 'none' }
  | { kind: 'pending'; deletion: AccountDeletion }
  | { kind: 'restored'; skipped: number };

/**
 * S18-D: after signing in, an account waiting to be deleted sees this over the whole app. Within the 30 days it can
 * restore (rejoining the households it left) or sign out; after them it can only sign out. If the check itself
 * fails, nothing is shown: the account has no households while it waits, so the app has nothing to show it.
 */
export function AccountRestoreGate({ api = defaultApi }: { api?: RestoreApi }) {
  const { session } = useAuth();
  const userId = session?.user.id;
  if (!userId) return null;
  return <RestoreCheck key={userId} api={api} />;
}

function RestoreCheck({ api }: { api: RestoreApi }) {
  const router = useRouter();
  const { refresh } = useHousehold();
  const [state, setState] = useState<State>({ kind: 'checking' });
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);

  useEffect(() => {
    let active = true;
    api.get().then(
      (deletion) => { if (active) setState(deletion ? { kind: 'pending', deletion } : { kind: 'none' }); },
      () => { if (active) setState({ kind: 'none' }); },
    );
    return () => { active = false; };
  }, [api]);

  if (state.kind === 'checking' || state.kind === 'none') return null;

  const finish = async () => {
    setState({ kind: 'none' });
    await refresh().catch(() => false);
    router.replace('/start');
  };
  const restore = () => run(async () => {
    setError('');
    let result: RestoreResult;
    try {
      result = await api.cancel(requestFor(pending, 'restore', newRequestId));
    } catch (failure) {
      if (errorText(failure) === 'DELETION_IN_PROGRESS' && state.kind === 'pending') {
        setState({ kind: 'pending', deletion: { ...state.deletion, restorable: false } });
      }
      return setError(deletionErrorMessage(failure));
    }
    if (result.skipped.length) return setState({ kind: 'restored', skipped: result.skipped.length });
    await finish();
  });
  const leave = () => run(async () => {
    setError('');
    try {
      await api.signOut();
    } catch (failure) {
      setError(authErrorMessage(failure));
    }
  });

  return <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
    <Screen title="계정 복구"><Card>
      {state.kind === 'restored' ? <>
        <Body>계정을 복구했어요.</Body>
        <Body>{`가족 공간 ${state.skipped}곳은 그사이 닫혔거나 인원이 가득 차서 돌아가지 못했어요. 다시 초대를 받아 참여해 주세요.`}</Body>
        <Button label="계속하기" disabled={busy} onPress={() => run(finish)} />
      </> : state.deletion.restorable ? <>
        <Body>탈퇴를 요청한 계정이에요.</Body>
        <Body>{`${householdMoment(state.deletion.purge_after)} 이후 계정과 혼자 쓰던 기록이 지워져요. 지금 복구하면 나갔던 가족 공간으로 돌아가요.`}</Body>
        <Button label={busy ? '처리 중…' : '계정 복구하기'} disabled={busy} onPress={restore} />
        <Button variant="outline" label="로그아웃" disabled={busy} onPress={leave} />
      </> : <>
        <Body>복구 기간이 지나 계정을 삭제하고 있어요. 이 계정은 복구할 수 없어요.</Body>
        <Button variant="outline" label="로그아웃" disabled={busy} onPress={leave} />
      </>}
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    </Card></Screen>
  </View>;
}
