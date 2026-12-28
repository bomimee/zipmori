import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { TaskRepeat } from '@/features/tasks/TaskRepeat';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// TSK-005; `id` is the occurrence (TaskOccurrenceId).
export default function TaskRepeatRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const signal = useFocusSignal();
  const leave = () => (router.canGoBack() ? router.back() : router.replace(`/tasks/${id}`));
  return <HouseholdStackRoute title="반복 설정">{(household) => <TaskRepeat key={`${household.id}:${id}`} householdId={household.id} occurrenceId={id}
    refreshSignal={signal} onSaved={leave} onCancel={leave} onClose={() => router.replace('/tasks')} />}</HouseholdStackRoute>;
}
