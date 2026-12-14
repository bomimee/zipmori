import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { EditTask } from '@/features/tasks/TaskFormScreens';

// TSK-002 EDIT
export default function EditTaskRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const leave = () => (router.canGoBack() ? router.back() : router.replace(`/tasks/${id}`));
  return <HouseholdStackRoute title="할 일 수정">{(household) => <EditTask key={`${household.id}:${id}`} householdId={household.id} occurrenceId={id}
    onSaved={leave} onCancel={leave} />}</HouseholdStackRoute>;
}
