import { useLocalSearchParams, useRouter } from 'expo-router';
import { DeadlineList } from '@/features/deadlines/DeadlineList';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// EXP-001, from the schedule on the home. `category=BIRTHDAY` starts on the family birthdays (S23-F, from the family tab).
export default function DeadlinesRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  const { category } = useLocalSearchParams<{ category?: string }>();
  const birthdays = category === 'BIRTHDAY';
  return <HouseholdStackRoute title={birthdays ? '가족 생일' : '만료일 관리'}>{(household) => <DeadlineList key={`${household.id}:${birthdays}`} householdId={household.id} refreshSignal={signal}
    initialCategory={birthdays ? 'BIRTHDAY' : undefined}
    onOpen={(deadline) => router.push(`/deadlines/${deadline.deadline_id}${deadline.category === 'BIRTHDAY' ? '?category=BIRTHDAY' : ''}`)}
    onAdd={() => router.push('/deadlines/new')} onAddBirthday={() => router.push('/deadlines/new?category=BIRTHDAY')}
    onCalendar={() => router.dismissTo('/(tabs)')} />}</HouseholdStackRoute>;
}
