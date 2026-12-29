import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { addHeartNotice } from '@/features/stickers/heartNotice';
import { useCommand, type PendingRequest } from '@/shared/commands';
import { formatDay, householdToday } from '@/shared/dates';
import { errorText } from '@/shared/errors';
import { Body, Button, Card, ChoiceGroup, EmptyState, Feedback, Heading, ListRow } from '@/shared/ui/components';
import { AnsweredTask, TaskMark } from './AnsweredTask';
import { TaskRowLeading } from './TaskPicture';
import {
  changeTaskStatus, groupTaskHistory, isStaleTaskError, taskErrorMessage, taskHistoryDetail, taskHistoryKindLabels, taskHistoryKinds,
  type TaskHistoryKind, type TaskHistoryRow,
} from './tasks';
import { requestFor, useTaskHistory } from './useTasks';

const kindChoices = taskHistoryKinds.map((value) => ({ value, label: taskHistoryKindLabels[value] }));
const emptyTexts: Record<TaskHistoryKind, string> = {
  ALL: '아직 지난 집안일이 없어요.', DONE: '아직 한 집안일이 없어요.', SKIPPED: '넘어간 집안일이 없어요.',
};

/**
 * TSK-001 '지난 기록' (S24-F): what was done and what was passed over, the latest day first. A chore passed over that had
 * been done after all is put right here; the rest is in its detail.
 */
export function TaskHistory({ householdId, refreshSignal = 0, onOpen }: { householdId: string; refreshSignal?: number; onOpen: (occurrenceId: string) => void }) {
  const { session } = useAuth();
  const me = session?.user.id;
  const names = useMemberNames();
  const [kind, setKind] = useState<TaskHistoryKind>('ALL');
  const [reload, setReload] = useState(0);
  // Said in the row's place until the list is read again; then the chore is among today's.
  const [righted, setRighted] = useState<Readonly<Record<string, string>>>({});
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  const list = useTaskHistory({ householdId, kind, signal: refreshSignal + reload });
  const today = householdToday();

  const setRight = (row: TaskHistoryRow) => run(async () => {
    setProblem(null);
    setError('');
    const id = row.occurrence_id;
    const input = { householdId, occurrenceId: id, action: 'COMPLETE' as const };
    try {
      await changeTaskStatus(input, requestFor(pending, input));
      pending.current = null;
      const text = `'${row.title}'을(를) 한 일로 바꿨어요.`;
      setRighted((current) => ({ ...current, [id]: text }));
      addHeartNotice(householdId, text, 'TASK', (update) => setRighted((current) => (current[id] ? { ...current, [id]: update(current[id]) } : current)));
    } catch (nextError) {
      if (isStaleTaskError(nextError) && errorText(nextError) !== 'STEPS_REMAINING') {
        setError(taskErrorMessage(nextError));
        setReload((value) => value + 1);
      } else setProblem({ id, text: taskErrorMessage(nextError) });
    }
  });

  return <>
    <ChoiceGroup label="기록 구분" options={kindChoices} value={kind} onChange={(next) => { setKind(next); setProblem(null); setError(''); }} />
    {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</Text>}
    {list.status === 'loading' && <Feedback state="loading" />}
    {list.status === 'error' && <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button label="다시 시도" onPress={list.retry} />
    </Card>}
    {list.status === 'ready' && list.rows.length === 0 && <Card><EmptyState emoji="📒">{emptyTexts[kind]}</EmptyState></Card>}
    {groupTaskHistory(list.rows).map(({ day, rows }) => <View key={day} style={styles.day}>
      <Heading>{formatDay(day, today)}</Heading>
      {rows.map((row) => {
        // Read again since then, it is a done one with a mark of its own.
        if (row.status === 'SKIPPED' && righted[row.occurrence_id]) return <AnsweredTask key={row.occurrence_id} done text={righted[row.occurrence_id]} />;
        const done = row.status === 'DONE';
        // Beside its button a passed-over one has room for the picture or the face, and its words say who.
        return <View key={row.occurrence_id} style={styles.entry}>
          <View style={styles.line}>
            <View style={styles.fill}><ListRow title={row.title} detail={taskHistoryDetail(row, me, today, names)} onPress={() => onOpen(row.occurrence_id)}
              leading={<View style={styles.leading}><TaskMark done={done} /><TaskRowLeading picture={row.picture} assignees={done && row.ended_by ? [row.ended_by] : []} me={me} /></View>} /></View>
            {!done && <Button variant="outline" label="사실 했어요" accessibilityLabel={`${row.title} 사실 했어요`} disabled={busy} onPress={() => void setRight(row)} />}
          </View>
          {problem?.id === row.occurrence_id && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{problem.text}</Text>}
        </View>;
      })}
    </View>)}
    {list.hasMore && <Button variant="outline" label={list.loadingMore ? '불러오는 중…' : '더 보기'} disabled={list.loadingMore} onPress={list.loadMore} />}
    {!!list.moreError && <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.moreError}</Text>}
    {list.status === 'ready' && kind !== 'DONE' && <Body>반복하는 집안일은 다음 차례가 오면 저절로 넘어가요. 저절로 완료되는 일은 없어요.</Body>}
  </>;
}

const styles = StyleSheet.create({
  day: { gap: 8 },
  entry: { gap: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fill: { flex: 1 },
  leading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
