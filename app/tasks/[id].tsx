import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { TaskDetail } from '@/features/tasks/TaskDetail';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// TSK-003; the id is the occurrence (TaskOccurrenceId).
export default function TaskDetailRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const signal = useFocusSignal();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/tasks'));
  return <HouseholdStackRoute title="할 일 상세">{(household) => <TaskDetail key={`${household.id}:${id}`} householdId={household.id} occurrenceId={id}
    refreshSignal={signal} onEdit={(task) => router.push(`/tasks/edit?id=${task.occurrence_id}`)}
    onSteps={(task) => router.push(`/tasks/steps?id=${task.occurrence_id}`)}
    onRepeat={(task) => router.push(`/tasks/repeat?id=${task.occurrence_id}`)}
    onOpenItem={(itemId) => router.push(`/items/${itemId}`)} onClose={close} />}</HouseholdStackRoute>;
}
