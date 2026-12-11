import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { TaskSteps } from '@/features/tasks/TaskSteps';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// TSK-004; `id` is the occurrence (TaskOccurrenceId).
export default function TaskStepsRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const signal = useFocusSignal();
  const back = () => (router.canGoBack() ? router.back() : router.replace(`/tasks/${id}`));
  return <HouseholdStackRoute title="세부 단계">{(household) => <TaskSteps key={`${household.id}:${id}`} householdId={household.id} occurrenceId={id}
    refreshSignal={signal} onBack={back} onClose={() => router.replace('/tasks')} />}</HouseholdStackRoute>;
}
