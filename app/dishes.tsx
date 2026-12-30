import { DishesView } from '@/features/fridge/DishesView';
import { HouseholdStackRoute } from '@/features/household/HouseholdStackRoute';
import { useFocusSignal } from '@/navigation/useFocusSignal';

// S24-O, from the fridge: what can be cooked from what is in it.
export default function DishesRoute() {
  const signal = useFocusSignal();
  return <HouseholdStackRoute title="해먹을 요리">{(household) => <DishesView key={household.id} householdId={household.id}
    refreshSignal={signal} />}</HouseholdStackRoute>;
}
