import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { NewsView } from '@/features/news/NewsView';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// S23-J, from the '우리집' card on home: what the household did together this week and the week before.
export default function NewsRoute() {
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="주간 가족 소식">{(household) => <NewsView key={household.id} householdId={household.id}
    refreshSignal={signal} />}</HouseholdStackRoute>;
}
