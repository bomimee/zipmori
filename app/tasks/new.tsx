import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { NewTask } from '@/features/tasks/TaskFormScreens';
import { isCalendarDate } from '@/shared/dates';

// TSK-002 create; `item` links the task to an item (ITM003_BTN_AddTask), `deadline` makes it a prep task of a deadline
// (EXP003_BTN_CreateTask), `due` starts on a calendar day (CAL001_BTN_Add), `title` starts with a name (S23-F, an idea for a birthday).
// Once or a repeat is chosen in the form (S24-C). Saving opens TSK-003.
export default function NewTaskRoute() {
  const router = useRouter();
  const { item, deadline, due, title } = useLocalSearchParams<{ item?: string; deadline?: string; due?: string; title?: string }>();
  const startTitle = typeof title === 'string' ? title.trim().slice(0, 100) : '';
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/tasks'));
  return <HouseholdStackRoute title="집안일 등록">{(household) => <NewTask key={`${household.id}:${item ?? ''}:${deadline ?? ''}:${due ?? ''}:${startTitle}`} householdId={household.id} itemId={item || undefined}
    deadlineId={deadline || undefined} dueDate={due && isCalendarDate(due) ? due : undefined} title={startTitle || undefined}
    onSaved={(id) => router.replace(`/tasks/${id}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
