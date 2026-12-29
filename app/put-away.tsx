import { useRouter } from 'expo-router';
import { PutAwayView } from '@/features/fridge/PutAwayView';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// S24-J-A, from the shopping tab: everything bought, put in the fridge in one go. The fridge opens in its place, so
// that going back from it leads to the shopping list.
export default function PutAwayRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="산 것 냉장고에 넣기">{(household) => <PutAwayView key={household.id} householdId={household.id}
    refreshSignal={signal} onOpenFridge={() => router.replace('/fridge')} onClose={() => router.dismissTo('/shopping')} />}</HouseholdStackRoute>;
}
