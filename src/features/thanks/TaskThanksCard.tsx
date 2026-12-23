import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberIds, useMemberNames } from '@/features/household/MemberNames';
import { memberLabel } from '@/features/household/members';
import { requestFor, useCommand, type PendingRequest } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { errorCode } from '@/shared/errors';
import { Body, Button, Card, Heading, StatusMessage } from '@/shared/ui/components';
import { createThanksRequestId, listTaskThanks, sendTaskThanks, thanksErrorMessage, thanksSenders, thanksSentMessage } from './thanks';

type Params = { householdId: string; occurrenceId: string };
const fetchThanks = ({ householdId, occurrenceId }: Params) => listTaskThanks(householdId, occurrenceId);
// The task is not as this screen shows it any more: finished by someone else, reopened, deleted, or its doer left.
const isStale = (error: unknown) => ['PT409', 'PT404'].includes(errorCode(error));

/**
 * S23-D on TSK-003, for a finished task: who thanked the one who finished it, and my own thanks when someone else did.
 * A hint like the home card: nothing is shown while the thanks cannot be read (for example before the server has the
 * feature) or when there is nothing to say. A refusal that means the task changed is handed to the detail, which
 * reads the task again.
 */
export function TaskThanksCard({ householdId, occurrenceId, doerId, refreshSignal = 0, onStale }: Params & {
  /** Who finished the task; null once that account is deleted. */
  doerId: string | null;
  refreshSignal?: number;
  onStale: (message: string) => void;
}) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const memberIds = useMemberIds();
  const [asked, setAsked] = useState(0);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const list = useLoaded(fetchThanks, { householdId, occurrenceId }, thanksErrorMessage, refreshSignal + asked);
  const known = list.status === 'ready';
  const thanks = list.value ?? [];
  // A doer who left the household cannot be thanked. Until the members are read, the server decides.
  const doerHere = !!doerId && (!memberIds.length || memberIds.includes(doerId));
  const mine = (!!doerId && sentTo === doerId) || thanks.some((entry) => entry.sender_id === me);
  const canThank = known && doerHere && doerId !== me && !mine;

  const send = () => void run(async () => {
    const input = { householdId, occurrenceId };
    setNotice('');
    setError('');
    try {
      const receipt = await sendTaskThanks(input, requestFor(pending, input, createThanksRequestId));
      pending.current = null;
      setSentTo(receipt.recipient_id);
      setNotice(thanksSentMessage(receipt, me, names));
      setAsked((count) => count + 1);
    } catch (failure) {
      if (isStale(failure)) onStale(thanksErrorMessage(failure));
      else setError(thanksErrorMessage(failure));
    }
  });

  if (!thanks.length && !canThank && !notice && !error) return null;
  return <Card>
    <Heading>고마워요</Heading>
    {thanks.length > 0 && <Body>{`고마워요를 보낸 가족: ${thanksSenders(thanks, me, names)}`}</Body>}
    {canThank && <Button label={busy ? '보내는 중…' : '💛 고마워요 보내기'} accessibilityLabel={`${memberLabel(doerId, me, names)}님에게 고마워요 보내기`}
      disabled={busy} onPress={send} />}
    {!!notice && <StatusMessage>{notice}</StatusMessage>}
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
  </Card>;
}
