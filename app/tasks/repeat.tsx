import { useLocalSearchParams, useRouter } from 'expo-router';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { TaskRepeat } from '@/features/tasks/TaskRepeat';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// TSK-005; `id` is the occurrence (TaskOccurrenceId). `from=new`: opened right after TSK-002 create, so leaving opens TSK-003.
export default function TaskRepeatRoute() {
  const router = useRouter();
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  const signal = useFocusSignal();
  const leave = () => (from !== 'new' && router.canGoBack() ? router.back() : router.replace(`/tasks/${id}`));
  return <HouseholdStackRoute title="반복 설정">{(household) => <TaskRepeat key={`${household.id}:${id}`} householdId={household.id} occurrenceId={id}
    refreshSignal={signal} startEnabled={from === 'new'} onSaved={leave} onCancel={leave} onClose={() => router.replace('/tasks')} />}</HouseholdStackRoute>;
}
