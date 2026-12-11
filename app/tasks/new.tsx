import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { NewTask } from '@/features/tasks/TaskFormScreens';

// TSK-002 create; `item` links the task to an item (ITM003_BTN_AddTask). Saving opens TSK-003.
export default function NewTaskRoute() {
  const router = useRouter();
  const { item } = useLocalSearchParams<{ item?: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/tasks'));
  return <HouseholdStackRoute title="할 일 등록">{(household) => <NewTask key={`${household.id}:${item ?? ''}`} householdId={household.id} itemId={item || undefined}
    onSaved={(id) => router.replace(`/tasks/${id}`)} onCancel={leave} />}</HouseholdStackRoute>;
}
