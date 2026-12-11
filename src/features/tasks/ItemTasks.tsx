import { Text } from 'react-native';
import { useAuth } from '@/features/auth/AuthProvider';
import { useMemberNames } from '@/features/household/MemberNames';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, Heading, ListRow } from '@/shared/ui/components';
import { assigneeSummary, formatDue, statusText } from './tasks';
import { useItemTasks } from './useTasks';

type Props = {
  householdId: string;
  itemId: string;
  signal?: number;
  /** TSK-003 for the row's occurrence. */
  onOpen: (occurrenceId: string) => void;
  /** ITM003_BTN_AddTask: TSK-002 with this item. */
  onAdd: () => void;
};

/** ITM003_LinkedTasks (QA-02): the item's tasks, open ones first by due date; a repeating task shows its next occurrence. */
export function ItemTasks({ householdId, itemId, signal = 0, onOpen, onAdd }: Props) {
  const { session } = useAuth();
  const names = useMemberNames();
  const list = useItemTasks(householdId, itemId, signal);
  const today = householdToday();
  const hidden = list.total - list.tasks.length;
  return <Card>
    <Heading>연관 할 일</Heading>
    {list.status === 'loading' && <Body>할 일을 불러오고 있어요.</Body>}
    {list.status === 'error' && <>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{list.error}</Text>
      <Button variant="outline" label="할 일 다시 불러오기" onPress={list.retry} />
    </>}
    {list.status === 'ready' && !list.tasks.length && <Body>이 물건과 연결된 할 일이 없어요. 청소나 점검처럼 이 물건으로 할 일을 만들어 보세요.</Body>}
    {list.tasks.map((task) => <ListRow key={task.task_id} title={task.title} onPress={() => onOpen(task.occurrence_id)}
      detail={[statusText(task), formatDue(task.due_date, task.due_time, today), assigneeSummary(task.assignees, session?.user.id, names),
        task.repeating && '반복'].filter(Boolean).join(' · ')} />)}
    {hidden > 0 && <Body>{`가까운 ${list.tasks.length}개만 보여요. 나머지 ${hidden}개는 할 일 탭에서 찾아 주세요.`}</Body>}
    <Button variant="outline" label="이 물건 관련 할 일 추가" onPress={onAdd} />
  </Card>;
}
