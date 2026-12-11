import { useLocalSearchParams, useRouter } from 'expo-router';
import { DeadlineDetail } from '@/features/deadlines/DeadlineDetail';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// EXP-003
export default function DeadlineDetailRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const signal = useFocusSignal();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/deadlines'));
  return <HouseholdStackRoute title="만료일 상세">{(household) => <DeadlineDetail key={`${household.id}:${id}`} householdId={household.id} deadlineId={id}
    refreshSignal={signal} onEdit={(deadline) => router.push(`/deadlines/edit?id=${deadline.deadline_id}`)}
    onAddTask={(deadline) => router.push(`/tasks/new?deadline=${deadline.deadline_id}`)}
    onOpenTask={(task) => router.push(`/tasks/${task.occurrence_id}`)} onClose={close} />}</HouseholdStackRoute>;
}
