import { useState } from 'react';
import { Text } from 'react-native';
import { Button, Card, Feedback } from '@/shared/ui/components';
import { useItemDetail } from '@/features/items/useItems';
import { TaskForm } from './TaskForm';
import { useTaskDetail } from './useTasks';

type Shared = { householdId: string; onSaved: (occurrenceId: string, next?: 'REPEAT') => void; onCancel: () => void };

/** TSK-002 create. A requested item (ITM003_BTN_AddTask) is read first so its name is shown. */
export function NewTask({ itemId, repeat = false, ...props }: Shared & { itemId?: string; repeat?: boolean }) {
  return itemId ? <NewTaskFor itemId={itemId} initialRepeat={repeat} {...props} /> : <TaskForm initialRepeat={repeat} {...props} />;
}

function NewTaskFor({ itemId, ...props }: Shared & { itemId: string; initialRepeat: boolean }) {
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
