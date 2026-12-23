import { useState } from 'react';
import { Text } from 'react-native';
import { householdToday } from '@/shared/dates';
import { Body, Button, Card, Feedback } from '@/shared/ui/components';
import type { Deadline } from '@/features/deadlines/deadlines';
import { useDeadlineDetail } from '@/features/deadlines/useDeadlines';
import { useItemDetail } from '@/features/items/useItems';
import { TaskForm } from './TaskForm';
import { useTaskDetail } from './useTasks';

type Shared = { householdId: string; onSaved: (occurrenceId: string, next?: 'REPEAT') => void; onCancel: () => void };

/**
 * TSK-002 create. A requested item (ITM003_BTN_AddTask) or deadline (EXP003_BTN_CreateTask) is read first so its name is
 * shown. `title` is the name to start from.
 */
export function NewTask({ itemId, deadlineId, dueDate, repeat = false, title, ...props }: Shared & {
  itemId?: string; deadlineId?: string; dueDate?: string; repeat?: boolean; title?: string;
}) {
  if (deadlineId) return <NewPrepTask deadlineId={deadlineId} title={title} {...props} />;
  return itemId ? <NewTaskFor itemId={itemId} initialRepeat={repeat} initialTitle={title} {...props} />
    : <TaskForm initialRepeat={repeat} initialDueDate={dueDate} initialTitle={title} {...props} />;
}

// D-10: a prep task never loses its deadline, so a deadline that cannot be read ends here instead of making a plain task.
function NewPrepTask({ deadlineId, title, ...props }: Shared & { deadlineId: string; title?: string }) {
  const detail = useDeadlineDetail(props.householdId, deadlineId);
  // While it is read again (after ASSIGNEE_NOT_ALLOWED) the form and what was typed stay; only who can be assigned changes.
  const [shown, setShown] = useState<Deadline | null>(null);
  if (detail.deadline && detail.deadline !== shown) setShown(detail.deadline);
  const deadline = detail.deadline ?? (detail.status === 'loading' ? shown : null);
  if (!deadline) {
    if (detail.status === 'loading') return <Feedback state="loading" />;
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <>
        <Body>준비 할 일은 만료일을 볼 수 있을 때만 만들 수 있어요.</Body>
        <Button label="돌아가기" onPress={props.onCancel} />
      </> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }
  // S23-F: what is prepared for a birthday is to be ready by that day, unless it has passed.
  const birthday = deadline.category === 'BIRTHDAY';
  return <TaskForm deadline={{ id: deadline.deadline_id, title: deadline.title, allowedAssignees: deadline.allowed_assignees, refresh: detail.retry, birthday }}
    initialTitle={title} initialDueDate={birthday && deadline.expires_on >= householdToday() ? deadline.expires_on : undefined} {...props} />;
}

function NewTaskFor({ itemId, ...props }: Shared & { itemId: string; initialRepeat: boolean; initialTitle?: string }) {
  const item = useItemDetail(props.householdId, itemId);
  const [withoutItem, setWithoutItem] = useState(false);
  if (withoutItem) return <TaskForm {...props} />;
  if (item.status === 'loading') return <Feedback state="loading" />;
  if (!item.item) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{item.error}</Text>
      {item.missing ? <Button label="물건 없이 할 일 만들기" onPress={() => setWithoutItem(true)} /> : <Button label="다시 시도" onPress={item.retry} />}
    </Card>;
  }
  return <TaskForm initialItem={{ id: item.item.id, name: item.item.name }} {...props} />;
}

/** TSK-002 EDIT, always starting from the latest stored copy. */
export function EditTask({ occurrenceId, ...props }: Shared & { occurrenceId: string }) {
  const detail = useTaskDetail(props.householdId, occurrenceId);
  if (detail.status === 'loading') return <Feedback state="loading" />;
  const task = detail.task;
  if (!task) {
    return <Card>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite">{detail.error}</Text>
      {detail.missing ? <Button label="할 일 목록으로" onPress={props.onCancel} /> : <Button label="다시 시도" onPress={detail.retry} />}
    </Card>;
  }
  return <TaskForm key={task.version} task={task} onReload={detail.retry} {...props} />;
}
