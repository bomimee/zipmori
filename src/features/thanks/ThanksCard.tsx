import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { AssigneeFaces } from '@/features/avatar/AssigneeFaces';
import { useMemberNames } from '@/features/household/MemberNames';
import { memberLabel } from '@/features/household/members';
import { requestFor, useCommand, type PendingRequest } from '@/shared/commands';
import { useLoaded } from '@/shared/data';
import { householdToday } from '@/shared/dates';
import { Card, ChipButton, Heading, ListRow, StatusMessage } from '@/shared/ui/components';
import {
  createThanksRequestId, listThankableTasks, sendTaskThanks, thankableDetail, thanksErrorMessage, thanksSentMessage, type ThankableTask,
} from './thanks';

const fetchThankable = ({ householdId }: { householdId: string }) => listThankableTasks(householdId);
// A task finished again by someone else is theirs to be thanked for, so the doer is part of what was thanked.
const thanked = (task: ThankableTask) => `${task.occurrence_id}:${task.completed_by}`;

/**
 * S23-D on home: what the family finished lately, each with one tap to say thanks. Like the unread badge it is a hint:
 * while it loads, when it cannot load (for example before the server has the feature) and when there is nothing to
 * thank for, the card is not there. What a tap answered stays until the home is shown again.
 */
export function ThanksCard({ householdId, refreshSignal = 0, onOpen }: {
  householdId: string; refreshSignal?: number;
  /** The finished task's detail (TSK-003). */
  onOpen: (occurrenceId: string) => void;
}) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const today = householdToday();
  const [sent, setSent] = useState<readonly string[]>([]);
  const [asked, setAsked] = useState(0);
  const [answer, setAnswer] = useState<{ visit: number; notice?: string; error?: string } | null>(null);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const list = useLoaded(fetchThankable, { householdId }, thanksErrorMessage, refreshSignal + asked);
  // There are rows only while the list is read. A thanked row leaves at once; the list read after the tap brings the next one.
  const tasks = (list.value ?? []).filter((task) => !sent.includes(thanked(task)));
  const said = answer?.visit === refreshSignal ? answer : null;

  const thank = (task: ThankableTask) => void run(async () => {
    const input = { householdId, occurrenceId: task.occurrence_id };
    setAnswer(null);
    try {
      const receipt = await sendTaskThanks(input, requestFor(pending, input, createThanksRequestId));
      pending.current = null;
      setSent((current) => [...current, thanked(task)]);
      setAnswer({ visit: refreshSignal, notice: `${thanksSentMessage(receipt, me, names)} (${task.title})` });
    } catch (failure) {
      setAnswer({ visit: refreshSignal, error: thanksErrorMessage(failure) });
    }
    // Either way the list is read again: without the thanked task, or as it is now when it had changed.
    setAsked((count) => count + 1);
  });

  if (!tasks.length && !said) return null;
  return <Card>
    <Heading>가족이 끝낸 일</Heading>
    {tasks.map((task) => <View key={thanked(task)} style={styles.row}>
      <View style={styles.task}>
        <ListRow title={task.title} detail={thankableDetail(task, me, today, names)} leading={<AssigneeFaces ids={[task.completed_by]} me={me} />}
          onPress={() => onOpen(task.occurrence_id)} />
      </View>
      <ChipButton stacked emoji="💛" label="고마워요" accessibilityLabel={`${memberLabel(task.completed_by, me, names)}님에게 고마워요 보내기: ${task.title}`}
        disabled={busy} onPress={() => thank(task)} />
    </View>)}
    {!!said?.notice && <StatusMessage>{said.notice}</StatusMessage>}
    {!!said?.error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{said.error}</Text>}
  </Card>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  task: { flex: 1 },
});
