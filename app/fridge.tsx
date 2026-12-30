import { useRouter } from 'expo-router';
import { FridgeView } from '@/features/fridge/FridgeView';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// S24-B-B, from a notice of a use-by date: the fridge of the shopping tab as a screen of its own, so that going back
// leads to the inbox. Opening the tab from there would put a second set of tabs over it.
export default function FridgeRoute() {
  const router = useRouter();
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="냉장고">{(household) => <FridgeView key={household.id} householdId={household.id}
    refreshSignal={signal} onReview={() => router.push('/fridge-waste')}
    onCook={() => router.push('/dishes')} />}</HouseholdStackRoute>;
}
