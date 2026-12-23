import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { NewTask } from '@/features/tasks/TaskFormScreens';
import { isCalendarDate } from '@/shared/dates';

// TSK-002 create; `item` links the task to an item (ITM003_BTN_AddTask), `deadline` makes it a prep task of a deadline
// (EXP003_BTN_CreateTask), `repeat=1` starts with `저장 후 반복 설정` (TSK001_BTN_Repeat), `due` starts on a calendar day (CAL001_BTN_Add),
// `title` starts with a name (S23-F, an idea for a birthday). Saving opens TSK-003, or TSK-005 when a repeat was asked for.
export default function NewTaskRoute() {
  const router = useRouter();
  const { item, deadline, repeat, due, title } = useLocalSearchParams<{ item?: string; deadline?: string; repeat?: string; due?: string; title?: string }>();
  const startTitle = typeof title === 'string' ? title.trim().slice(0, 100) : '';
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/tasks'));
  return <HouseholdStackRoute title="할 일 등록">{(household) => <NewTask key={`${household.id}:${item ?? ''}:${deadline ?? ''}:${repeat ?? ''}:${due ?? ''}:${startTitle}`} householdId={household.id} itemId={item || undefined}
    deadlineId={deadline || undefined} dueDate={due && isCalendarDate(due) ? due : undefined} title={startTitle || undefined}
    repeat={repeat === '1'}
    onSaved={(id, next) => router.replace(next === 'REPEAT' ? `/tasks/repeat?id=${id}&from=new` : `/tasks/${id}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
