import { useRouter } from 'expo-router';
import { DeadlineList } from '@/features/deadlines/DeadlineList';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// EXP-001, from the schedule tab.
export default function DeadlinesRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="만료일 관리">{(household) => <DeadlineList key={household.id} householdId={household.id} refreshSignal={signal}
    onOpen={(deadline) => router.push(`/deadlines/${deadline.deadline_id}`)} onAdd={() => router.push('/deadlines/new')}
    onCalendar={() => router.push('/calendar')} />}</HouseholdStackRoute>;
}
